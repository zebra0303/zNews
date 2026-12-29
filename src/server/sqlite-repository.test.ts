import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { calculateKeywordScores, MS_PER_DAY } from '@/domain/scoring/time-decay';
import type { Article } from '@/domain/types';
import { verifyPassword } from './password';
import { SqliteNewsRepository } from './sqlite-repository';

const tempDirs: string[] = [];

function createTempRepo(dbFileName = 'test.db'): {
  repo: SqliteNewsRepository;
  dbPath: string;
  dir: string;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, dbFileName);
  return { repo: new SqliteNewsRepository(dbPath), dbPath, dir };
}

function seedUser(repo: SqliteNewsRepository, username: string, email = `${username}@example.com`) {
  return repo.createUser({
    username,
    email,
    passwordHash: null,
    role: 'user',
    mustChangePassword: false,
  });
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
  it('automatically backs up and migrates legacy v1 single-user DB into madgf account idempotently', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-legacy-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'znews.db');

    // Create a legacy v1 database matching the pre-migration schema
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE interaction_events (
        id TEXT PRIMARY KEY,
        article_id TEXT NOT NULL,
        keywords_json TEXT NOT NULL,
        weight REAL NOT NULL,
        type TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        compacted INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE read_articles (
        article_id TEXT PRIMARY KEY,
        read_at INTEGER NOT NULL
      );
      CREATE TABLE bookmarks (
        article_id TEXT PRIMARY KEY,
        article_json TEXT NOT NULL,
        bookmarked_at INTEGER NOT NULL
      );
      CREATE TABLE keyword_rules (
        keyword TEXT PRIMARY KEY,
        display_label TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE exclusion_rules (
        id TEXT PRIMARY KEY,
        target_keyword TEXT,
        target_display_label TEXT,
        exclude_phrase TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE dismissed_articles (
        article_id TEXT PRIMARY KEY,
        dismissed_at INTEGER NOT NULL
      );
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );
      CREATE TABLE article_meta (
        article_id TEXT PRIMARY KEY,
        image_url TEXT,
        summary TEXT,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    legacyDb
      .prepare(
        `INSERT INTO interaction_events (id, article_id, keywords_json, weight, type, timestamp, compacted)
         VALUES ('ev-legacy-1', 'art-legacy-1', '["양자컴퓨터"]', 1.0, 'click', 1700000000000, 0)`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO read_articles (article_id, read_at) VALUES ('art-legacy-1', 1700000000000)`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO bookmarks (article_id, article_json, bookmarked_at) VALUES (?, ?, 1700000001000)`
      )
      .run(sampleArticle.id, JSON.stringify(sampleArticle));
    legacyDb
      .prepare(
        `INSERT INTO keyword_rules (keyword, display_label, status, updated_at) VALUES ('양자컴퓨터', '양자컴퓨터', 'pinned', 1700000002000)`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO exclusion_rules (id, target_keyword, target_display_label, exclude_phrase, created_at)
         VALUES ('ex-legacy-1', '애플', '애플', '주가', 1700000003000)`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO dismissed_articles (article_id, dismissed_at) VALUES ('art-dis-1', 1700000004000)`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES ('user-settings', '{"halfLifeDays":25,"maxDynamicKeywords":8,"onboardingCompleted":true}')`
      )
      .run();
    legacyDb
      .prepare(
        `INSERT INTO article_meta (article_id, image_url, summary, status, updated_at)
         VALUES ('shared-1', 'https://cdn.example.com/s1.jpg', 'Shared summary', 'ok', 1700000005000)`
      )
      .run();
    legacyDb.close();

    // Opening with SqliteNewsRepository triggers backup + v1 -> v2 migration
    const repo = new SqliteNewsRepository(dbPath);
    const backups = fs
      .readdirSync(dir)
      .filter((f) => f.includes('.pre-multiuser-') && f.endsWith('.bak'));
    expect(backups).toHaveLength(1);

    const madgf = repo.getUserByUsername('madgf');
    expect(madgf).not.toBeNull();
    expect(madgf!.email).toBe('zebra0303@gmail.com');
    expect(madgf!.role).toBe('admin');
    expect(madgf!.mustChangePassword).toBe(true);
    expect(await verifyPassword('1234', madgf!.passwordHash)).toBe(true);
    expect(await verifyPassword('wrong', madgf!.passwordHash)).toBe(false);

    const userRepo = repo.forUser(madgf!.id);
    const snap = await userRepo.getStateSnapshot();
    expect(snap.events).toHaveLength(1);
    expect(snap.events[0].id).toBe('ev-legacy-1');
    expect(snap.readArticleIds).toEqual(['art-legacy-1']);
    expect(snap.bookmarks).toHaveLength(1);
    expect(snap.rules).toHaveLength(1);
    expect(snap.exclusionRules).toHaveLength(1);
    expect(snap.dismissedArticleIds).toEqual(['art-dis-1']);
    expect(snap.settings.halfLifeDays).toBe(25);
    expect(snap.settings.onboardingCompleted).toBe(true);

    // Shared article cache stays intact
    expect(repo.getCachedArticleMeta('shared-1')?.imageUrl).toBe('https://cdn.example.com/s1.jpg');
    repo.close();

    // Reopening again is idempotent (no additional backup, user unchanged)
    const repo2 = new SqliteNewsRepository(dbPath);
    const backupsAfter = fs
      .readdirSync(dir)
      .filter((f) => f.includes('.pre-multiuser-') && f.endsWith('.bak'));
    expect(backupsAfter).toHaveLength(1);
    expect(repo2.getUserByUsername('madgf')?.id).toBe(madgf!.id);
    repo2.close();
  });

  it('isolates all personalization data completely between users', async () => {
    const { repo } = createTempRepo();
    const userA = seedUser(repo, 'alice');
    const userB = seedUser(repo, 'bob');
    const repoA = repo.forUser(userA.id);
    const repoB = repo.forUser(userB.id);

    await repoA.addEvent({
      id: 'ev-shared-id',
      articleId: 'art-1',
      keywords: ['아이폰18'],
      weight: 1.0,
      type: 'click',
      timestamp: 1_700_000_000_000,
    });
    await repoB.addEvent({
      id: 'ev-shared-id',
      articleId: 'art-1',
      keywords: ['양자컴퓨터'],
      weight: 1.0,
      type: 'click',
      timestamp: 1_700_000_000_000,
    });
    await repoA.saveBookmark({ articleId: 'bm-1', article: sampleArticle, bookmarkedAt: 100 });
    await repoB.saveBookmark({
      articleId: 'bm-1',
      article: { ...sampleArticle, title: 'Bob bookmark' },
      bookmarkedAt: 200,
    });
    await repoA.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'pinned',
      updatedAt: 100,
    });
    await repoB.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'muted',
      updatedAt: 200,
    });
    await repoA.addExclusionRule({ id: 'ex-1', excludePhrase: '광고', createdAt: 100 });
    await repoB.addExclusionRule({ id: 'ex-1', excludePhrase: '루머', createdAt: 200 });
    await repoA.addDismissedArticleId('art-dis-1');
    await repoB.addDismissedArticleId('art-dis-2');
    await repoA.saveSettings({
      halfLifeDays: 14,
      maxDynamicKeywords: 5,
      onboardingCompleted: true,
    });
    await repoB.saveSettings({
      halfLifeDays: 30,
      maxDynamicKeywords: 10,
      onboardingCompleted: false,
    });

    // Mutations in A must never affect B
    await repoA.renameKeyword('아이폰18', 'iPhone 18');
    await repoA.clearEvents();
    await repoA.clearDismissedArticleIds();
    await repoA.removeBookmark('bm-1');

    const snapA = await repoA.getStateSnapshot();
    const snapB = await repoB.getStateSnapshot();

    expect(snapA.events).toHaveLength(0);
    expect(snapA.bookmarks).toHaveLength(0);
    expect(snapA.dismissedArticleIds).toHaveLength(0);
    expect(snapA.settings.halfLifeDays).toBe(14);

    expect(snapB.events).toHaveLength(1);
    expect(snapB.events[0].keywords).toEqual(['양자컴퓨터']);
    expect(snapB.bookmarks[0].article.title).toBe('Bob bookmark');
    expect(snapB.rules[0].status).toBe('muted');
    expect(snapB.exclusionRules[0].excludePhrase).toBe('루머');
    expect(snapB.dismissedArticleIds).toEqual(['art-dis-2']);
    expect(snapB.settings.halfLifeDays).toBe(30);
    expect(snapB.settings.onboardingCompleted).toBe(false);

    repo.close();
  });

  it('persists events, read articles, bookmarks, rules, exclusions, dismissed, and settings across reopen', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sqlite-persist-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'znews.db');

    const repo1 = new SqliteNewsRepository(dbPath);
    const user = seedUser(repo1, 'madgf', 'zebra0303@gmail.com');
    const u1 = repo1.forUser(user.id);
    await u1.addEvent({
      id: 'ev-1',
      articleId: sampleArticle.id,
      keywords: ['아이폰18', '애플'],
      weight: 1.0,
      type: 'click',
      timestamp: 1_700_000_000_000,
    });
    await u1.saveBookmark({
      articleId: sampleArticle.id,
      article: sampleArticle,
      bookmarkedAt: 1_700_000_001_000,
    });
    await u1.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'pinned',
      updatedAt: 1_700_000_002_000,
    });
    await u1.addExclusionRule({
      id: 'ex-1',
      targetKeyword: '애플',
      targetDisplayLabel: '애플',
      excludePhrase: '주가',
      createdAt: 1_700_000_003_000,
    });
    await u1.addDismissedArticleId('art_dismissed_1');
    await u1.saveSettings({
      halfLifeDays: 28,
      maxDynamicKeywords: 10,
      onboardingCompleted: true,
    });
    repo1.close();

    // Reopen from disk to prove durability
    const repo2 = new SqliteNewsRepository(dbPath);
    const snapshot = await repo2.forUser(user.id).getStateSnapshot();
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
    const { repo } = createTempRepo();
    const userRepo = repo.forUser(seedUser(repo, 'alice').id);
    await userRepo.addEvent({
      id: 'e1',
      articleId: 'manual:아이폰18',
      keywords: ['아이폰18', '애플'],
      weight: 3.0,
      type: 'manual_boost',
      timestamp: 1_700_000_000_000,
    });
    await userRepo.upsertKeywordRule({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      status: 'pinned',
      updatedAt: 1_700_000_001_000,
    });
    await userRepo.addExclusionRule({
      id: 'ex-1',
      targetKeyword: '아이폰18',
      targetDisplayLabel: '아이폰18',
      excludePhrase: '케이스',
      createdAt: 1_700_000_002_000,
    });

    await userRepo.renameKeyword('아이폰18', 'iPhone 18 Pro');
    const afterRename = await userRepo.getStateSnapshot();
    expect(afterRename.events[0].keywords).toEqual(['iPhone 18 Pro', '애플']);
    expect(afterRename.events[0].articleId).toBe('manual:iphone 18 pro');
    expect(afterRename.rules[0].keyword).toBe('iphone 18 pro');
    expect(afterRename.exclusionRules[0].targetKeyword).toBe('iphone 18 pro');
    expect(afterRename.exclusionRules[0].targetDisplayLabel).toBe('iPhone 18 Pro');

    await userRepo.deleteKeyword('iPhone 18 Pro');
    const afterDelete = await userRepo.getStateSnapshot();
    expect(afterDelete.events[0].keywords).toEqual(['애플']);
    expect(afterDelete.rules).toHaveLength(0);

    await userRepo.deleteKeyword('애플');
    expect(await userRepo.getEvents()).toHaveLength(0);
    repo.close();
  });

  it('10-year compaction compacts per-user without collisions and prunes expired sessions', async () => {
    const { repo } = createTempRepo();
    const userA = seedUser(repo, 'alice');
    const userB = seedUser(repo, 'bob');
    const repoA = repo.forUser(userA.id);
    const repoB = repo.forUser(userB.id);
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0);
    const day365Ago = NOW - 365 * MS_PER_DAY;
    const day900Ago = NOW - 900 * MS_PER_DAY;

    // Expired & active sessions
    repo.createSession(userA.id, 'expired-hash', NOW - 10 * MS_PER_DAY, 7 * MS_PER_DAY);
    repo.createSession(userA.id, 'active-hash', NOW - 1 * MS_PER_DAY, 7 * MS_PER_DAY);

    for (let i = 0; i < 200; i += 1) {
      await repoA.addEvent({
        id: `old365-a-${i}`,
        articleId: `art-365-a-${i}`,
        keywords: ['아이폰17'],
        weight: 1.0,
        type: 'click',
        timestamp: day365Ago + i * 1000,
      });
    }
    await repoB.addEvent({
      id: 'old365-b-1',
      articleId: 'art-365-b-1',
      keywords: ['아이폰17'],
      weight: 2.0,
      type: 'like',
      timestamp: day365Ago,
    });
    for (let i = 0; i < 50; i += 1) {
      await repoA.addEvent({
        id: `ancient-${i}`,
        articleId: `art-900-${i}`,
        keywords: ['아이폰14'],
        weight: 1.0,
        type: 'click',
        timestamp: day900Ago + i * 1000,
      });
    }
    await repoA.addEvent({
      id: 'today-1',
      articleId: 'art-today-1',
      keywords: ['아이폰18'],
      weight: 1.0,
      type: 'click',
      timestamp: NOW,
    });

    const beforeA = await repoA.getEvents();
    const report = repo.runMaintenance(NOW);
    expect(report.prunedAncientEvents).toBe(50);
    expect(report.prunedExpiredSessions).toBe(1);
    expect(report.compactedSourceEvents).toBe(201);
    expect(report.compactedBucketsWritten).toBe(2);

    const afterA = await repoA.getEvents();
    const afterB = await repoB.getEvents();
    expect(afterA).toHaveLength(2);
    expect(afterB).toHaveLength(1);
    expect(afterB[0].weight).toBeCloseTo(2.0, 5);

    const scoresBefore = calculateKeywordScores(beforeA, [], 30, NOW);
    const scoresAfter = calculateKeywordScores(afterA, [], 30, NOW);
    expect(scoresAfter[0].keyword).toBe('아이폰18');
    expect(
      Math.abs(
        (scoresBefore.find((s) => s.keyword === '아이폰17')?.score ?? 0) -
          (scoresAfter.find((s) => s.keyword === '아이폰17')?.score ?? 0)
      )
    ).toBeLessThan(0.01);

    expect(repo.getSessionWithUser('expired-hash', NOW)).toBeNull();
    expect(repo.getSessionWithUser('active-hash', NOW)).not.toBeNull();
    repo.close();
  });

  it('bounds read_articles and dismissed_articles independently per user', async () => {
    const { repo } = createTempRepo();
    const repoA = repo.forUser(seedUser(repo, 'alice').id);
    const repoB = repo.forUser(seedUser(repo, 'bob').id);

    for (let i = 0; i < 20; i += 1) {
      await repoA.addDismissedArticleId(`a-${i}`);
    }
    for (let i = 0; i < 5; i += 1) {
      await repoB.addDismissedArticleId(`b-${i}`);
    }

    repo.runMaintenance(Date.now(), { maxDismissedArticles: 10, maxReadArticles: 10 });
    expect(await repoA.getDismissedArticleIds()).toHaveLength(10);
    expect(await repoB.getDismissedArticleIds()).toHaveLength(5);
    repo.close();
  });

  it('creates OAuth users with unique auto-generated usernames on collision', () => {
    const { repo } = createTempRepo();
    const u1 = repo.createUserWithOAuth({
      email: 'alice@gmail.com',
      provider: 'google',
      providerAccountId: 'sub-1',
    });
    const u2 = repo.createUserWithOAuth({
      email: 'alice@outlook.com',
      provider: 'google',
      providerAccountId: 'sub-2',
    });
    const u3 = repo.createUserWithOAuth({
      email: 'alice@yahoo.com',
      provider: 'google',
      providerAccountId: 'sub-3',
    });

    expect(u1.username).toBe('alice');
    expect(u2.username).toBe('alice_2');
    expect(u3.username).toBe('alice_3');
    expect(repo.toAuthUser(u1).hasGoogleLinked).toBe(true);
    expect(repo.toAuthUser(u1).hasPassword).toBe(false);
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

  it('prevents duplicate click/like/bookmark events per article even after compaction', async () => {
    const { repo } = createTempRepo();
    const userRepo = repo.forUser(seedUser(repo, 'alice').id);
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0);
    const day120Ago = NOW - 120 * MS_PER_DAY;

    expect(
      await userRepo.addEvent({
        id: 'click-1',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: day120Ago,
      })
    ).toBe(true);
    expect(
      await userRepo.addEvent({
        id: 'click-2-other-browser',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: day120Ago + 300_000,
      })
    ).toBe(false);

    repo.runMaintenance(NOW);
    expect(
      await userRepo.addEvent({
        id: 'click-3-after-compaction',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: NOW,
      })
    ).toBe(false);

    expect(
      await userRepo.addEvent({
        id: 'like-1',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW,
      })
    ).toBe(true);
    expect(
      await userRepo.addEvent({
        id: 'like-2-dup',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW + 1000,
      })
    ).toBe(false);
    await userRepo.removeEventsByArticleAndType('art-once', 'like');
    expect(
      await userRepo.addEvent({
        id: 'like-3-relike',
        articleId: 'art-once',
        keywords: ['양자컴퓨터'],
        weight: 2.5,
        type: 'like',
        timestamp: NOW + 2000,
      })
    ).toBe(true);

    expect(
      await userRepo.addEvent({
        id: 'boost-1',
        articleId: 'manual:양자컴퓨터',
        keywords: ['양자컴퓨터'],
        weight: 3.0,
        type: 'manual_boost',
        timestamp: NOW,
      })
    ).toBe(true);
    expect(
      await userRepo.addEvent({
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

  it('prunes expired article_meta (>30d) and article_reader_cache (>14d) and handles chunked batch lookups', () => {
    const { repo } = createTempRepo();
    const NOW = Date.UTC(2036, 11, 20, 12, 0, 0);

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

    const ids: string[] = [];
    for (let i = 0; i < 230; i += 1) {
      const id = `chunk_art_${i}`;
      ids.push(id);
      if (i % 50 === 0) {
        repo.setCachedArticleMeta(id, { summary: `Summary ${i}`, status: 'ok' }, NOW);
      }
    }
    expect(repo.getCachedArticleMetaBatch(ids).size).toBe(5);
    expect(repo.getCachedArticleMetaBatch(ids).get('chunk_art_200')?.summary).toBe('Summary 200');
    repo.close();
  });

  it('stores, consumes once, and expires mobile auth transfer codes', () => {
    const { repo } = createTempRepo();
    const user = seedUser(repo, 'mobile_user');
    const now = 1_800_000_000_000;

    repo.createAuthTransferCode({
      codeHash: 'hash-valid',
      userId: user.id,
      nonceChallenge: 'challenge-123',
      returnTo: '/admin',
      nowMs: now,
      ttlMs: 60_000,
    });

    const consumed = repo.consumeAuthTransferCode('hash-valid', now + 10_000);
    expect(consumed).toEqual({
      userId: user.id,
      nonceChallenge: 'challenge-123',
      returnTo: '/admin',
    });
    // Replay must return null
    expect(repo.consumeAuthTransferCode('hash-valid', now + 11_000)).toBeNull();

    // Expired code returns null and gets deleted
    repo.createAuthTransferCode({
      codeHash: 'hash-expired',
      userId: user.id,
      nonceChallenge: 'challenge-456',
      returnTo: '/',
      nowMs: now,
      ttlMs: 1_000,
    });
    expect(repo.consumeAuthTransferCode('hash-expired', now + 2_000)).toBeNull();
    repo.close();
  });
});
