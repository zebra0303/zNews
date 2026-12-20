import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Article,
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  KeywordRule,
} from '../domain/types';
import {
  DEFAULT_USER_SETTINGS,
  IndexedDBRepository,
  MemoryRepository,
  type NewsRepository,
  createDefaultRepository,
} from './index';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: overrides.id ?? 'art-1',
    title: overrides.title ?? 'Sample Article',
    summary: overrides.summary ?? 'Sample summary text.',
    url: overrides.url ?? 'https://example.com/art-1',
    source: overrides.source ?? 'hn',
    sourceLabel: overrides.sourceLabel ?? 'Hacker News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'en',
    publishedAt: overrides.publishedAt ?? new Date(NOW).toISOString(),
    keywords: overrides.keywords ?? ['ai', 'systems'],
    originKeyword: overrides.originKeyword,
  };
}

function makeEvent(
  overrides: Partial<InteractionEvent> & Pick<InteractionEvent, 'id' | 'keywords'>
): InteractionEvent {
  return {
    id: overrides.id,
    articleId: overrides.articleId ?? 'art-1',
    keywords: overrides.keywords,
    weight: overrides.weight ?? 1.0,
    type: overrides.type ?? 'click',
    timestamp: overrides.timestamp ?? NOW,
  };
}

function makeBookmark(
  articleId: string,
  bookmarkedAt: number,
  overrides: Partial<Article> = {}
): BookmarkedArticle {
  return {
    articleId,
    article: makeArticle({ id: articleId, ...overrides }),
    bookmarkedAt,
  };
}

function runRepositoryContractTests(label: string, createRepo: () => NewsRepository) {
  describe(`${label} contract`, () => {
    it('supports event CRUD, removeEventsByArticleAndType, and clearEvents without erasing other stores', async () => {
      const repo = createRepo();
      expect(await repo.getEvents()).toEqual([]);

      const e1 = makeEvent({ id: 'e1', articleId: 'art-1', type: 'click', keywords: ['AI'] });
      const e2 = makeEvent({ id: 'e2', articleId: 'art-1', type: 'like', keywords: ['AI'] });
      const e3 = makeEvent({ id: 'e3', articleId: 'art-2', type: 'click', keywords: ['Rust'] });

      await repo.addEvent(e1);
      await repo.addEvent(e2);
      await repo.addEvent(e3);

      const allEvents = await repo.getEvents();
      expect(allEvents).toHaveLength(3);

      await repo.removeEventsByArticleAndType('art-1', 'click');
      const afterRemove = await repo.getEvents();
      expect(afterRemove.map((e) => e.id).sort()).toEqual(['e2', 'e3']);

      await repo.saveBookmark(makeBookmark('art-1', NOW));
      await repo.upsertKeywordRule({
        keyword: 'ai',
        displayLabel: 'AI',
        status: 'pinned',
        updatedAt: NOW,
      });
      await repo.addExclusionRule({
        id: 'ex-1',
        excludePhrase: 'crypto',
        createdAt: NOW,
      });
      await repo.addDismissedArticleId('art-99');
      await repo.saveSettings({
        halfLifeDays: 14,
        maxDynamicKeywords: 8,
        onboardingCompleted: true,
      });

      await repo.clearEvents();

      expect(await repo.getEvents()).toEqual([]);
      expect(await repo.getBookmarks()).toHaveLength(1);
      expect(await repo.getKeywordRules()).toHaveLength(1);
      expect(await repo.getExclusionRules()).toHaveLength(1);
      expect(await repo.getDismissedArticleIds()).toEqual(['art-99']);
      expect(await repo.getSettings()).toEqual({
        halfLifeDays: 14,
        maxDynamicKeywords: 8,
        onboardingCompleted: true,
      });
    });

    it('supports bookmark CRUD sorted by bookmarkedAt descending', async () => {
      const repo = createRepo();
      expect(await repo.getBookmarks()).toEqual([]);

      await repo.saveBookmark(makeBookmark('art-older', NOW - 2000, { title: 'Older' }));
      await repo.saveBookmark(makeBookmark('art-newer', NOW, { title: 'Newer' }));
      await repo.saveBookmark(makeBookmark('art-mid', NOW - 1000, { title: 'Middle' }));

      const sorted = await repo.getBookmarks();
      expect(sorted.map((b) => b.articleId)).toEqual(['art-newer', 'art-mid', 'art-older']);

      // Upsert existing bookmark updates timestamp and order
      await repo.saveBookmark(makeBookmark('art-older', NOW + 1000, { title: 'Updated Older' }));
      const updated = await repo.getBookmarks();
      expect(updated.map((b) => b.articleId)).toEqual(['art-older', 'art-newer', 'art-mid']);
      expect(updated[0].article.title).toBe('Updated Older');

      await repo.removeBookmark('art-mid');
      expect((await repo.getBookmarks()).map((b) => b.articleId)).toEqual([
        'art-older',
        'art-newer',
      ]);
    });

    it('supports keyword rule upsert and delete using normalized keys', async () => {
      const repo = createRepo();
      expect(await repo.getKeywordRules()).toEqual([]);

      const rule: KeywordRule = {
        keyword: 'Machine Learning',
        displayLabel: 'Machine Learning',
        status: 'pinned',
        updatedAt: NOW,
      };
      await repo.upsertKeywordRule(rule);

      const rules = await repo.getKeywordRules();
      expect(rules).toHaveLength(1);
      expect(rules[0].keyword).toBe('machine learning');
      expect(rules[0].status).toBe('pinned');

      await repo.upsertKeywordRule({
        keyword: 'machine learning',
        displayLabel: 'ML',
        status: 'muted',
        updatedAt: NOW + 1000,
      });

      const updatedRules = await repo.getKeywordRules();
      expect(updatedRules).toHaveLength(1);
      expect(updatedRules[0].status).toBe('muted');
      expect(updatedRules[0].displayLabel).toBe('ML');

      await repo.deleteKeywordRule('Machine Learning');
      expect(await repo.getKeywordRules()).toEqual([]);
    });

    it('migrates events (with intra-event dedup), rules, and conditional exclusion rules on renameKeyword', async () => {
      const repo = createRepo();

      await repo.addEvent(
        makeEvent({
          id: 'evt-manual',
          articleId: 'manual:artificial intelligence',
          type: 'manual_boost',
          keywords: ['Artificial Intelligence'],
        })
      );
      await repo.addEvent(
        makeEvent({
          id: 'evt-multi',
          articleId: 'art-1',
          type: 'click',
          keywords: ['AI', 'Artificial Intelligence', 'Systems'],
        })
      );
      await repo.addEvent(
        makeEvent({
          id: 'evt-unrelated',
          articleId: 'art-2',
          type: 'click',
          keywords: ['Rust'],
        })
      );

      await repo.upsertKeywordRule({
        keyword: 'artificial intelligence',
        displayLabel: 'Artificial Intelligence',
        status: 'pinned',
        updatedAt: NOW,
      });

      await repo.addExclusionRule({
        id: 'ex-cond',
        targetKeyword: 'artificial intelligence',
        targetDisplayLabel: 'Artificial Intelligence',
        excludePhrase: 'hype',
        createdAt: NOW,
      });
      await repo.addExclusionRule({
        id: 'ex-global',
        excludePhrase: 'sponsor',
        createdAt: NOW - 1000,
      });
      await repo.addExclusionRule({
        id: 'ex-other-cond',
        targetKeyword: 'rust',
        targetDisplayLabel: 'Rust',
        excludePhrase: 'gaming',
        createdAt: NOW - 2000,
      });

      // No-op on blank input
      await repo.renameKeyword('   ', 'AI');
      await repo.renameKeyword('artificial intelligence', '   ');

      await repo.renameKeyword('Artificial Intelligence', '  AI  ');

      const events = await repo.getEvents();
      const manualEvt = events.find((e) => e.id === 'evt-manual');
      const multiEvt = events.find((e) => e.id === 'evt-multi');
      const unrelatedEvt = events.find((e) => e.id === 'evt-unrelated');

      expect(manualEvt?.articleId).toBe('manual:ai');
      expect(manualEvt?.keywords).toEqual(['AI']);
      expect(multiEvt?.articleId).toBe('art-1');
      expect(multiEvt?.keywords).toEqual(['AI', 'Systems']);
      expect(unrelatedEvt?.keywords).toEqual(['Rust']);

      const rules = await repo.getKeywordRules();
      expect(rules).toHaveLength(1);
      expect(rules[0]).toMatchObject({
        keyword: 'ai',
        displayLabel: 'AI',
        status: 'pinned',
      });

      const exclusions = await repo.getExclusionRules();
      const cond = exclusions.find((r) => r.id === 'ex-cond');
      const global = exclusions.find((r) => r.id === 'ex-global');
      const otherCond = exclusions.find((r) => r.id === 'ex-other-cond');
      expect(cond).toMatchObject({
        targetKeyword: 'ai',
        targetDisplayLabel: 'AI',
        excludePhrase: 'hype',
      });
      expect(global?.targetKeyword).toBeUndefined();
      expect(otherCond?.targetKeyword).toBe('rust');
    });

    it('preserves existing target KeywordRule when renaming an old rule into an already-ruled keyword', async () => {
      const repo = createRepo();

      await repo.upsertKeywordRule({
        keyword: 'llm',
        displayLabel: 'LLM',
        status: 'pinned',
        updatedAt: NOW,
      });
      await repo.upsertKeywordRule({
        keyword: 'ai',
        displayLabel: 'ai',
        status: 'muted',
        updatedAt: NOW + 500,
      });

      await repo.renameKeyword('LLM', 'AI');

      const rules = await repo.getKeywordRules();
      expect(rules).toHaveLength(1);
      expect(rules[0].keyword).toBe('ai');
      expect(rules[0].status).toBe('muted');
      expect(rules[0].displayLabel).toBe('AI');
    });

    it('updates displayLabel in place when renameKeyword changes casing only', async () => {
      const repo = createRepo();

      await repo.addEvent(
        makeEvent({
          id: 'evt-case',
          articleId: 'manual:ai',
          type: 'manual_boost',
          keywords: ['ai', 'Rust'],
        })
      );
      await repo.upsertKeywordRule({
        keyword: 'ai',
        displayLabel: 'ai',
        status: 'pinned',
        updatedAt: NOW,
      });
      await repo.addExclusionRule({
        id: 'ex-case',
        targetKeyword: 'ai',
        targetDisplayLabel: 'ai',
        excludePhrase: 'hype',
        createdAt: NOW,
      });

      await repo.renameKeyword('ai', 'AI');

      const [evt] = await repo.getEvents();
      expect(evt.articleId).toBe('manual:ai');
      expect(evt.keywords).toEqual(['AI', 'Rust']);

      const [rule] = await repo.getKeywordRules();
      expect(rule).toMatchObject({ keyword: 'ai', displayLabel: 'AI', status: 'pinned' });

      const [ex] = await repo.getExclusionRules();
      expect(ex).toMatchObject({ targetKeyword: 'ai', targetDisplayLabel: 'AI' });
    });

    it('removes keyword from multi-keyword events, deletes now-empty events, and deletes KeywordRule on deleteKeyword', async () => {
      const repo = createRepo();

      await repo.addEvent(
        makeEvent({
          id: 'evt-only-ai',
          articleId: 'manual:ai',
          keywords: ['AI'],
        })
      );
      await repo.addEvent(
        makeEvent({
          id: 'evt-multi',
          articleId: 'art-1',
          keywords: ['AI', 'Compilers'],
        })
      );
      await repo.upsertKeywordRule({
        keyword: 'ai',
        displayLabel: 'AI',
        status: 'pinned',
        updatedAt: NOW,
      });
      await repo.upsertKeywordRule({
        keyword: 'compilers',
        displayLabel: 'Compilers',
        status: 'pinned',
        updatedAt: NOW,
      });

      // No-op on blank input
      await repo.deleteKeyword('   ');
      expect(await repo.getEvents()).toHaveLength(2);

      await repo.deleteKeyword('AI');

      const events = await repo.getEvents();
      expect(events).toHaveLength(1);
      expect(events[0].id).toBe('evt-multi');
      expect(events[0].keywords).toEqual(['Compilers']);

      const rules = await repo.getKeywordRules();
      expect(rules).toHaveLength(1);
      expect(rules[0].keyword).toBe('compilers');
    });

    it('supports global and conditional exclusion rules sorted by createdAt desc', async () => {
      const repo = createRepo();
      expect(await repo.getExclusionRules()).toEqual([]);

      const globalRule: ExclusionRule = {
        id: 'ex-1',
        excludePhrase: 'crypto',
        createdAt: NOW - 1000,
      };
      const conditionalRule: ExclusionRule = {
        id: 'ex-2',
        targetKeyword: 'Apple',
        targetDisplayLabel: 'Apple',
        excludePhrase: 'rumor',
        createdAt: NOW,
      };

      await repo.addExclusionRule(globalRule);
      await repo.addExclusionRule(conditionalRule);

      const rules = await repo.getExclusionRules();
      expect(rules.map((r) => r.id)).toEqual(['ex-2', 'ex-1']);
      expect(rules[0].targetKeyword).toBe('apple');
      expect(rules[0].targetDisplayLabel).toBe('Apple');
      expect(rules[1].targetKeyword).toBeUndefined();

      await repo.deleteExclusionRule('ex-1');
      expect((await repo.getExclusionRules()).map((r) => r.id)).toEqual(['ex-2']);
    });

    it('supports dismissed article IDs add, dedup, get, and clear', async () => {
      const repo = createRepo();
      expect(await repo.getDismissedArticleIds()).toEqual([]);

      await repo.addDismissedArticleId('art-1');
      await repo.addDismissedArticleId('art-2');
      await repo.addDismissedArticleId('art-1');

      const dismissed = await repo.getDismissedArticleIds();
      expect(dismissed.sort()).toEqual(['art-1', 'art-2']);

      await repo.clearDismissedArticleIds();
      expect(await repo.getDismissedArticleIds()).toEqual([]);
    });

    it('persists settings and clamps halfLifeDays [7, 35] and maxDynamicKeywords [1, 12]', async () => {
      const repo = createRepo();
      expect(await repo.getSettings()).toEqual(DEFAULT_USER_SETTINGS);

      await repo.saveSettings({
        halfLifeDays: 2,
        maxDynamicKeywords: 99,
        onboardingCompleted: true,
      });

      expect(await repo.getSettings()).toEqual({
        halfLifeDays: 7,
        maxDynamicKeywords: 12,
        onboardingCompleted: true,
      });

      await repo.saveSettings({
        halfLifeDays: 100,
        maxDynamicKeywords: 0,
        onboardingCompleted: false,
      });

      expect(await repo.getSettings()).toEqual({
        halfLifeDays: 35,
        maxDynamicKeywords: 1,
        onboardingCompleted: false,
      });

      await repo.saveSettings({
        halfLifeDays: Number.NaN,
        maxDynamicKeywords: Number.POSITIVE_INFINITY,
        onboardingCompleted: true,
      });

      expect(await repo.getSettings()).toEqual({
        halfLifeDays: 21,
        maxDynamicKeywords: 10,
        onboardingCompleted: true,
      });
    });
  });
}

runRepositoryContractTests('MemoryRepository', () => new MemoryRepository());
runRepositoryContractTests(
  'IndexedDBRepository',
  () => new IndexedDBRepository(`znews-test-${crypto.randomUUID()}`)
);

describe('createDefaultRepository', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates an IndexedDBRepository when indexedDB is available', async () => {
    const repo = await createDefaultRepository();
    expect(repo).toBeInstanceOf(IndexedDBRepository);
    expect(await repo.getSettings()).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('falls back to MemoryRepository when indexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const repo = await createDefaultRepository();
    expect(repo).toBeInstanceOf(MemoryRepository);
    expect(await repo.getSettings()).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('falls back to MemoryRepository when indexedDB.open throws', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('Blocked');
      },
    });
    const repo = await createDefaultRepository();
    expect(repo).toBeInstanceOf(MemoryRepository);
    expect(await repo.getSettings()).toEqual(DEFAULT_USER_SETTINGS);
  });
});
