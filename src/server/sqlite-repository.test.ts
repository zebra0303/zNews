import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { calculateKeywordScores, MS_PER_DAY } from '@/domain/scoring/time-decay';
import type { Article, InteractionEvent } from '@/domain/types';
import { SqliteNewsRepository } from './sqlite-repository';

const tempDirs: string[] = [];

function createTempRepo(dbFileName = 'test.db'): SqliteNewsRepository {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-'));
  tempDirs.push(dir);
  return new SqliteNewsRepository(path.join(dir, dbFileName));
}

const sampleArticle: Article = {
  id: 'art_1111222233334444',
  title: '애플 아이폰18 프로 공개',
  summary: '요약',
  url: 'https://example.com/iphone18',
  source: 'google-news-ko',
  sourceLabel: '전자신문',
  category: 'tech',
  language: 'ko',
  publishedAt: '2026-12-20T00:00:00.000Z',
  keywords: ['아이폰18', '애플'],
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SqliteNewsRepository', () => {
  it('persists events, read articles, bookmarks, rules, exclusions, dismissed, and settings across reopen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-persist-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'znews.db');

    const repo1 = new SqliteNewsRepository(dbPath);
    await repo1.addEvent({
      id: 'ev-1',
      articleId: sampleArticle.id,
      keywords: ['아이폰18', '애플'],
      weight: 1.0,
      type: 'click',
      timestamp: 1_700_000_000_000,
    });
    await repo1.saveBookmark({
      articleId: sampleArticle.id,
      article: sampleArticle,
      bookmarkedAt: 1_700_000_001_000,
    });
    await repo1.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'pinned',
      updatedAt: 1_700_000_002_000,
    });
    await repo1.addExclusionRule({
      id: 'ex-1',
      targetKeyword: '애플',
      targetDisplayLabel: '애플',
      excludePhrase: '주가',
      createdAt: 1_700_000_003_000,
    });
    await repo1.addDismissedArticleId('art_dismissed_1');
    await repo1.saveSettings({
      halfLifeDays: 28,
      maxDynamicKeywords: 10,
      onboardingCompleted: true,
    });
    repo1.close();

    // Reopen from disk to prove durability
    const repo2 = new SqliteNewsRepository(dbPath);
    const snapshot = await repo2.getStateSnapshot();
    expect(snapshot.events).toHaveLength(1);
    expect(snapshot.readArticleIds).toContain(sampleArticle.id);
    expect(snapshot.bookmarks).toHaveLength(1);
    expect(snapshot.rules).toHaveLength(1);
    expect(snapshot.exclusionRules).toHaveLength(1);
    expect(snapshot.dismissedArticleIds).toEqual(['art_dismissed_1']);
    expect(snapshot.settings).toEqual({
      halfLifeDays: 28,
      maxDynamicKeywords: 10,
      onboardingCompleted: true,
    });
    repo2.close();
  });

  it('atomically renames and deletes keywords across events, rules, and exclusion rules', async () => {
    const repo = createTempRepo();
    await repo.addEvent({
      id: 'e1',
      articleId: 'manual:아이폰18',
      keywords: ['아이폰18', '애플'],
      weight: 3.0,
      type: 'manual_boost',
      timestamp: 1_700_000_000_000,
    });
    await repo.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'pinned',
      updatedAt: 1_700_000_001_000,
    });
    await repo.addExclusionRule({
      id: 'ex-1',
      targetKeyword: '아이폰18',
      targetDisplayLabel: '아이폰18',
      excludePhrase: '케이스',
      createdAt: 1_700_000_002_000,
    });

    await repo.renameKeyword('아이폰18', 'iPhone 18 Pro');
    const afterRename = await repo.getStateSnapshot();
    expect(afterRename.events[0].keywords).toEqual(['iPhone 18 Pro', '애플']);
    expect(afterRename.events[0].articleId).toBe('manual:iphone 18 pro');
    expect(afterRename.rules[0].keyword).toBe('iphone 18 pro');
    expect(afterRename.exclusionRules[0].targetKeyword).toBe('iphone 18 pro');
    expect(afterRename.exclusionRules[0].targetDisplayLabel).toBe('iPhone 18 Pro');

    await repo.deleteKeyword('iPhone 18 Pro');
    const afterDelete = await repo.getStateSnapshot();
    expect(afterDelete.events[0].keywords).toEqual(['애플']);
    expect(afterDelete.rules).toHaveLength(0);

    await repo.deleteKeyword('애플');
    expect(await repo.getEvents()).toHaveLength(0);
    repo.close();
  });

  it('10-year compaction: compacts 90..730d raw events into daily buckets, prunes >730d, and preserves time-decay accuracy', async () => {
    const repo = createTempRepo();
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0); // 10 years in the future!
    const day365Ago = NOW - 365 * MS_PER_DAY;
    const day900Ago = NOW - 900 * MS_PER_DAY;

    // Seed 200 clicks on 아이폰17 from 365 days ago (window: 90..730d -> compacted to 1 row!)
    for (let i = 0; i < 200; i += 1) {
      const ev: InteractionEvent = {
        id: `old365-${i}`,
        articleId: `art-365-${i}`,
        keywords: ['아이폰17'],
        weight: 1.0,
        type: 'click',
        timestamp: day365Ago + i * 1000,
      };
      await repo.addEvent(ev);
    }

    // Seed 50 clicks from 900 days ago (>730d -> pruned!)
    for (let i = 0; i < 50; i += 1) {
      await repo.addEvent({
        id: `ancient-${i}`,
        articleId: `art-900-${i}`,
        keywords: ['아이폰14'],
        weight: 1.0,
        type: 'click',
        timestamp: day900Ago + i * 1000,
      });
    }

    // Seed 1 recent click on 아이폰18 today (window: <90d -> kept exact!)
    await repo.addEvent({
      id: 'today-1',
      articleId: 'art-today-1',
      keywords: ['아이폰18'],
      weight: 1.0,
      type: 'click',
      timestamp: NOW,
    });

    const beforeEvents = await repo.getEvents();
    expect(beforeEvents.length).toBe(251);

    // Run 10-year maintenance compaction
    const report = repo.runMaintenance(NOW);
    expect(report.prunedAncientEvents).toBe(50);
    expect(report.compactedSourceEvents).toBe(200);
    expect(report.compactedBucketsWritten).toBe(1);

    const afterEvents = await repo.getEvents();
    // 251 raw rows shrunk to just 2 rows (1 compacted bucket + 1 today's exact event)!
    expect(afterEvents).toHaveLength(2);

    // Verify Time-Decay invariant still holds with identical precision at H=30
    const scoresBefore = calculateKeywordScores(beforeEvents, [], 30, NOW);
    const scoresAfter = calculateKeywordScores(afterEvents, [], 30, NOW);
    expect(scoresAfter[0].keyword).toBe('아이폰18');
    expect(scoresAfter[0].score).toBeCloseTo(1.0, 5);
    const before17 = scoresBefore.find((s) => s.keyword === '아이폰17')?.score ?? 0;
    const after17 = scoresAfter.find((s) => s.keyword === '아이폰17')?.score ?? 0;
    // Daily noon bucket stays within tiny sub-day precision of exact sum
    expect(Math.abs(before17 - after17)).toBeLessThan(0.01);
    expect(scoresAfter.find((s) => s.keyword === '아이폰14')).toBeUndefined();

    // Read article status is still retained in bounded read_articles table
    const snapshot = await repo.getStateSnapshot();
    expect(snapshot.readArticleIds).toContain('art-today-1');
    repo.close();
  });

  it('bounds read_articles and dismissed_articles tables to prevent unbounded 10-year growth', async () => {
    const repo = createTempRepo();
    for (let i = 0; i < 30; i += 1) {
      await repo.addDismissedArticleId(`d-${i}`);
    }
    repo.runMaintenance(Date.now(), { maxDismissedArticles: 10, maxReadArticles: 10 });
    const dismissed = await repo.getDismissedArticleIds();
    expect(dismissed).toHaveLength(10);
    repo.close();
  });

  it('persists article_meta thumbnail and summary cache across reopen and batch lookup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-meta-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'meta.db');

    const repo1 = new SqliteNewsRepository(dbPath);
    repo1.setCachedArticleMeta('art_meta_1', {
      imageUrl: 'https://cdn.example.com/m1.jpg',
      summary: 'Cached summary for article 1',
      status: 'ok',
    });
    repo1.setCachedArticleMeta('art_meta_2', {
      status: 'empty',
    });
    repo1.close();

    const repo2 = new SqliteNewsRepository(dbPath);
    const single = repo2.getCachedArticleMeta('art_meta_1');
    expect(single?.imageUrl).toBe('https://cdn.example.com/m1.jpg');
    expect(single?.summary).toBe('Cached summary for article 1');
    expect(single?.status).toBe('ok');

    const batch = repo2.getCachedArticleMetaBatch(['art_meta_1', 'art_meta_2', 'missing']);
    expect(batch.size).toBe(2);
    expect(batch.get('art_meta_2')?.status).toBe('empty');
    repo2.close();
  });

  it('prevents duplicate click/like/bookmark events per article even across devices and after compaction', async () => {
    const repo = createTempRepo();
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0);
    const day120Ago = NOW - 120 * MS_PER_DAY;

    // First click succeeds; second click with a new event ID is rejected as duplicate
    expect(
      await repo.addEvent({
        id: 'click-1',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: day120Ago,
      })
    ).toBe(true);
    expect(
      await repo.addEvent({
        id: 'click-2-other-browser',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: day120Ago + 300_000,
      })
    ).toBe(false);
    expect((await repo.getEvents()).filter((e) => e.type === 'click')).toHaveLength(1);

    // Even after 90-day compaction turns the click row into a daily bucket,
    // read_articles still blocks re-scoring the same article
    repo.runMaintenance(NOW);
    expect(
      await repo.addEvent({
        id: 'click-3-after-compaction',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: NOW,
      })
    ).toBe(false);

    // Duplicate like is rejected, but re-liking after removal succeeds
    expect(
      await repo.addEvent({
        id: 'like-1',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW,
      })
    ).toBe(true);
    expect(
      await repo.addEvent({
        id: 'like-2-dup',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW + 1000,
      })
    ).toBe(false);
    await repo.removeEventsByArticleAndType('art-once', 'like');
    expect(
      await repo.addEvent({
        id: 'like-3-relike',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW + 2000,
      })
    ).toBe(true);

    // Multiple manual_boost events for the same keyword remain allowed
    expect(
      await repo.addEvent({
        id: 'boost-1',
        articleId: 'manual:양자컴퓨터',
        keywords: ['양자컴퓨터'],
        weight: 3.0,
        type: 'manual_boost',
        timestamp: NOW,
      })
    ).toBe(true);
    expect(
      await repo.addEvent({
        id: 'boost-2',
        articleId: 'manual:양자컴퓨터',
        keywords: ['양자컴퓨터'],
        weight: 3.0,
        type: 'manual_boost',
        timestamp: NOW + 1000,
      })
    ).toBe(true);

    repo.close();
  });

  it('prunes expired article_meta (>30d) and article_reader_cache (>14d) and handles chunked batch lookups (>200 IDs)', () => {
    const repo = createTempRepo();
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0);

    // Seed expired & fresh meta + reader rows
    repo.setCachedArticleMeta(
      'old-meta',
      { summary: 'Old meta', status: 'ok' },
      NOW - 45 * MS_PER_DAY
    );
    repo.setCachedArticleMeta(
      'fresh-meta',
      { summary: 'Fresh meta', status: 'ok' },
      NOW - 2 * MS_PER_DAY
    );
    repo.setCachedArticleReader(
      'old-reader',
      { paragraphs: ['Old body'], status: 'ok' },
      NOW - 20 * MS_PER_DAY
    );
    repo.setCachedArticleReader(
      'fresh-reader',
      { paragraphs: ['Fresh body'], status: 'ok' },
      NOW - 2 * MS_PER_DAY
    );

    repo.runMaintenance(NOW);

    expect(repo.getCachedArticleMeta('old-meta')).toBeNull();
    expect(repo.getCachedArticleMeta('fresh-meta')?.summary).toBe('Fresh meta');
    expect(repo.getCachedArticleReader('old-reader')).toBeNull();
    expect(repo.getCachedArticleReader('fresh-reader')?.paragraphs).toEqual(['Fresh body']);

    // Verify chunked batch lookup handles >200 IDs cleanly
    const ids: string[] = [];
    for (let i = 0; i < 230; i += 1) {
      const id = `chunk_art_${i}`;
      ids.push(id);
      if (i % 50 === 0) {
        repo.setCachedArticleMeta(id, { summary: `Summary ${i}`, status: 'ok' }, NOW);
      }
    }
    const batch = repo.getCachedArticleMetaBatch(ids);
    expect(batch.size).toBe(5);
    expect(batch.get('chunk_art_200')?.summary).toBe('Summary 200');
    repo.close();
  });
});
