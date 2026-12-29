import { describe, expect, it, vi } from 'vitest';
import type { Article, DefaultFeedsResponse, SearchFeedsResponse } from '@/domain/types';
import { AuthRequiredError } from '@/repositories/http-repository';
import { MemoryRepository } from '@/repositories/memory-repository';
import { createNewsStore } from './use-news-store';

const BASE_NOW = Date.parse('2026-12-20T03:00:00.000Z');

function makeArticle(overrides: Partial<Article> & Pick<Article, 'id' | 'title'>): Article {
  return {
    summary: overrides.summary ?? `${overrides.title} summary`,
    url: overrides.url ?? `https://example.com/${overrides.id}`,
    source: overrides.source ?? 'google-news-ko',
    sourceLabel: overrides.sourceLabel ?? 'Google News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'ko',
    publishedAt: overrides.publishedAt ?? new Date(BASE_NOW - 3_600_000).toISOString(),
    keywords: overrides.keywords ?? [],
    originKeyword: overrides.originKeyword,
    ...overrides,
  };
}

function makeDefaultResponse(articles: Article[]): DefaultFeedsResponse {
  return {
    articles,
    sourceStatuses: {
      hn: { ok: true, count: articles.filter((a) => a.source === 'hn').length },
      arxiv: { ok: true, count: articles.filter((a) => a.source === 'arxiv').length },
      quanta: { ok: true, count: articles.filter((a) => a.source === 'quanta').length },
      googleNewsKo: {
        ok: true,
        count: articles.filter((a) => a.source === 'google-news-ko').length,
      },
    },
    fetchedAt: new Date(BASE_NOW).toISOString(),
  };
}

function makeSearchResponse(
  query: string,
  lang: 'ko' | 'en',
  articles: Article[]
): SearchFeedsResponse {
  return {
    query,
    lang,
    articles,
    fetchedAt: new Date(BASE_NOW).toISOString(),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function toUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

describe('useNewsStore', () => {
  it('boosts clicked keyword, fetches /api/feeds/search, and elevates fetched articles to top', async () => {
    const repo = new MemoryRepository();
    const defaultArticles = [
      makeArticle({
        id: 'def-general',
        title: '일반 과학 소식',
        source: 'quanta',
        category: 'science',
        language: 'en',
        keywords: ['Quantum'],
        publishedAt: new Date(BASE_NOW - 10 * 60_000).toISOString(),
      }),
      makeArticle({
        id: 'def-iphone',
        title: '아이폰18 카메라 루머 공개',
        source: 'google-news-ko',
        language: 'ko',
        keywords: ['아이폰18', '카메라'],
        publishedAt: new Date(BASE_NOW - 20 * 60_000).toISOString(),
      }),
    ];
    const searchIphoneArticles = [
      makeArticle({
        id: 'dyn-iphone-1',
        title: '아이폰18 프로 카메라 양산 일정 확정',
        source: 'google-news-ko',
        language: 'ko',
        keywords: ['아이폰18', '카메라'],
        originKeyword: '아이폰18',
        publishedAt: new Date(BASE_NOW - 30 * 60_000).toISOString(),
      }),
    ];

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse(defaultArticles));
      }
      if (url.pathname === '/api/feeds/search') {
        const q = url.searchParams.get('q') ?? '';
        const lang = (url.searchParams.get('lang') ?? 'ko') as 'ko' | 'en';
        if (q === '아이폰18' && lang === 'ko') {
          return jsonResponse(makeSearchResponse(q, lang, searchIphoneArticles));
        }
        return jsonResponse(makeSearchResponse(q, lang, []));
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });

    let currentNow = BASE_NOW;
    const store = createNewsStore({ repository: repo, fetcher, now: () => currentNow });

    await store.getState().hydrate();
    expect(store.getState().isHydrated).toBe(true);
    expect(store.getState().defaultArticles).toHaveLength(2);

    await store.getState().recordArticleClick(defaultArticles[1]);

    const searchCalls = fetcher.mock.calls
      .map(([input]) => new URL(toUrlString(input), 'http://localhost'))
      .filter((url) => url.pathname === '/api/feeds/search');

    expect(
      searchCalls.some(
        (url) => url.searchParams.get('q') === '아이폰18' && url.searchParams.get('lang') === 'ko'
      )
    ).toBe(true);

    expect(store.getState().isArticleRead('def-iphone')).toBe(true);
    const visible = store.getState().getVisibleArticles();
    expect(visible.map((a) => a.id)).toEqual(['dyn-iphone-1', 'def-iphone', 'def-general']);

    // Personalized and language filters narrow the blended feed accurately
    store.getState().setSelectedCategory('personalized');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toEqual(['dyn-iphone-1', 'def-iphone']);
    store.getState().setSelectedCategory('all');
    store.getState().setSelectedLanguage('en');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toEqual(['def-general']);
    store.getState().setSelectedLanguage('all');

    // Re-clicking an already-read article must never add duplicate score (even after 60s or days)
    const eventCountBefore = store.getState().events.length;
    const scoreBefore =
      store.getState().keywordScores.find((k) => k.keyword === '아이폰18')?.score ?? 0;

    currentNow += 59_999;
    await store.getState().recordArticleClick(defaultArticles[1]);
    expect(store.getState().events.length).toBe(eventCountBefore);

    currentNow += 60 * 60_000;
    await store.getState().recordArticleClick(defaultArticles[1]);
    expect(store.getState().events.length).toBe(eventCountBefore);
    expect(
      store.getState().keywordScores.find((k) => k.keyword === '아이폰18')?.score ?? 0
    ).toBeCloseTo(scoreBefore, 5);
  });

  it('completes onboarding, seeds keywords, persists flag, fetches searches, and populates feed', async () => {
    const repo = new MemoryRepository();
    await repo.upsertKeywordRule({
      keyword: 'gpt-5',
      displayLabel: 'GPT-5',
      status: 'muted',
      updatedAt: BASE_NOW - 10_000,
    });

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      if (url.pathname === '/api/feeds/search') {
        const q = url.searchParams.get('q') ?? '';
        const lang = (url.searchParams.get('lang') ?? 'en') as 'ko' | 'en';
        return jsonResponse(
          makeSearchResponse(q, lang, [
            makeArticle({
              id: `onb-${q}`,
              title: `${q} headline`,
              language: lang,
              keywords: [q],
              originKeyword: q,
            }),
          ])
        );
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();
    store.getState().reopenOnboarding();
    expect(store.getState().showOnboardingOverride).toBe(true);

    await store.getState().completeOnboarding(['아이폰18', 'GPT-5', 'Riemann', '아이폰 18', 'a']);

    const state = store.getState();
    expect(state.settings.onboardingCompleted).toBe(true);
    expect(state.showOnboardingOverride).toBe(false);
    expect((await repo.getSettings()).onboardingCompleted).toBe(true);

    // Muted keyword should be unmuted on onboarding selection
    expect(state.rules.find((r) => r.keyword === 'gpt-5')).toBeUndefined();

    const searchQueries = fetcher.mock.calls
      .map(([input]) => new URL(toUrlString(input), 'http://localhost'))
      .filter((url) => url.pathname === '/api/feeds/search')
      .map((url) => `${url.searchParams.get('lang')}:${url.searchParams.get('q')}`);

    expect(searchQueries.sort()).toEqual(['en:GPT-5', 'en:Riemann', 'ko:아이폰18']);

    const visibleIds = state
      .getVisibleArticles()
      .map((a) => a.id)
      .sort();
    expect(visibleIds).toEqual(['onb-GPT-5', 'onb-Riemann', 'onb-아이폰18']);
  });

  it('caps onboarding to 10 keywords, limits dynamic search concurrency to 4, and supports skipping with 0 keywords', async () => {
    const repo = new MemoryRepository();
    let inFlight = 0;
    let maxInFlight = 0;
    const deferreds: Array<() => void> = [];

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      const q = url.searchParams.get('q') ?? '';
      const lang = (url.searchParams.get('lang') ?? 'en') as 'ko' | 'en';
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);

      const gate = createDeferred<void>();
      deferreds.push(() => gate.resolve());
      await gate.promise;

      inFlight -= 1;
      return jsonResponse(makeSearchResponse(q, lang, []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    const twelveKeywords = Array.from({ length: 12 }, (_, idx) => `Topic${idx + 1}`);
    const onboardingPromise = store.getState().completeOnboarding(twelveKeywords);

    // Wait for first batch of workers to enter fetch
    await vi.waitFor(() => {
      expect(deferreds.length).toBe(4);
    });
    expect(store.getState().activeDynamicQueries.length).toBe(10);

    // Drain queued fetches one tick at a time
    let resolvedCount = 0;
    while (resolvedCount < 10) {
      await vi.waitFor(() => {
        expect(deferreds.length).toBeGreaterThan(resolvedCount);
      });
      deferreds[resolvedCount]();
      resolvedCount += 1;
    }

    await onboardingPromise;

    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBe(4);
    expect(store.getState().activeDynamicQueries).toEqual([]);
    expect(store.getState().getTopKeywords(30)).toHaveLength(10);

    // Skipping onboarding with 0 keywords still marks completed
    const skipRepo = new MemoryRepository();
    const skipStore = createNewsStore({
      repository: skipRepo,
      fetcher: vi.fn<typeof fetch>(async () => jsonResponse(makeDefaultResponse([]))),
      now: () => BASE_NOW,
    });
    await skipStore.getState().completeOnboarding([]);
    expect(skipStore.getState().settings.onboardingCompleted).toBe(true);
    expect((await skipRepo.getSettings()).onboardingCompleted).toBe(true);
  });

  it('dismissArticle applies -1.5 negative affinity for plain dismiss and skips dislike on quickExclusion rules', async () => {
    const repo = new MemoryRepository();
    const coinA = makeArticle({
      id: 'coin-1',
      title: '코인 급등 뉴스',
      keywords: ['코인', '비트코인'],
    });
    const coinB = makeArticle({
      id: 'coin-2',
      title: '코인 시장 전망',
      keywords: ['코인'],
    });
    const iphoneStock = makeArticle({
      id: 'iphone-stock',
      title: '아이폰18 주가 급락',
      keywords: ['아이폰18', '주가'],
    });
    const iphoneTech = makeArticle({
      id: 'iphone-tech',
      title: '아이폰18 신규 카메라 공개',
      keywords: ['아이폰18', '카메라'],
    });
    const reactArticle = makeArticle({
      id: 'react-1',
      title: 'React 20 발표',
      keywords: ['React'],
    });

    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse(makeDefaultResponse([coinA, coinB, iphoneStock, iphoneTech, reactArticle]))
    );

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    // Conditional quickExclusion adds rule + dismissal WITHOUT recording a -1.5 dislike event
    await store.getState().dismissArticle(iphoneStock, {
      targetKeyword: '아이폰18',
      targetDisplayLabel: '아이폰18',
      excludePhrase: '주가',
    });

    expect(store.getState().dismissedArticleIds).toContain('iphone-stock');
    expect(store.getState().exclusionRules).toHaveLength(1);
    expect(store.getState().exclusionRules[0]).toMatchObject({
      targetKeyword: '아이폰18',
      excludePhrase: '주가',
    });
    expect(store.getState().negativeAffinities['아이폰18']).toBeUndefined();
    expect(store.getState().events).toHaveLength(0);
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toContain('iphone-tech');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).not.toContain('iphone-stock');

    // Plain dismiss (without excludePhrase) still applies -1.5 negative affinity
    await store.getState().dismissArticle(coinA);

    const state = store.getState();
    expect(state.dismissedArticleIds).toContain('coin-1');
    expect(state.negativeAffinities['코인']).toBe(-1.5);

    // coin-1 dismissed, coin-2 suppressed by -1.5 negative affinity, iphone-stock excluded by rule
    const visibleIds = state.getVisibleArticles().map((a) => a.id);
    expect(visibleIds).toEqual(expect.arrayContaining(['iphone-tech', 'react-1']));
    expect(visibleIds).not.toContain('coin-1');
    expect(visibleIds).not.toContain('coin-2');
    expect(visibleIds).not.toContain('iphone-stock');

    await store.getState().clearDismissedArticles();
    expect(store.getState().dismissedArticleIds).toEqual([]);
    expect(await repo.getDismissedArticleIds()).toEqual([]);
  });

  it('supports conditional exclusion rules targeting a specific keyword', async () => {
    const repo = new MemoryRepository();
    const articles = [
      makeArticle({
        id: 'apple-stock',
        title: '애플 주가 급락',
        keywords: ['애플', '주가'],
      }),
      makeArticle({
        id: 'apple-iphone',
        title: '애플 아이폰18 출시',
        keywords: ['애플', '아이폰18'],
      }),
      makeArticle({
        id: 'nvidia-stock',
        title: '엔비디아 주가 급등',
        keywords: ['엔비디아', '주가'],
      }),
    ];

    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(makeDefaultResponse(articles)));
    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    await store.getState().addExclusionRule({
      targetKeyword: '애플',
      targetDisplayLabel: '애플',
      excludePhrase: '주가',
    });

    const visibleIds = store
      .getState()
      .getVisibleArticles()
      .map((a) => a.id);
    expect(visibleIds).not.toContain('apple-stock');
    expect(visibleIds).toContain('apple-iphone');
    expect(visibleIds).toContain('nvidia-stock');

    const ruleId = store.getState().exclusionRules[0].id;
    await store.getState().deleteExclusionRule(ruleId);
    expect(store.getState().exclusionRules).toHaveLength(0);
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toContain('apple-stock');
  });

  it('handles Admin renameKeyword, adjustKeywordBoost, and deleteKeyword with repo persistence & feed re-sync', async () => {
    const repo = new MemoryRepository();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      const q = url.searchParams.get('q') ?? '';
      const lang = (url.searchParams.get('lang') ?? 'en') as 'ko' | 'en';
      return jsonResponse(
        makeSearchResponse(q, lang, [
          makeArticle({
            id: `dyn-${lang}-${q}`,
            title: `${q} update`,
            language: lang,
            keywords: [q],
            originKeyword: q,
          }),
        ])
      );
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();
    await store.getState().addManualKeyword('아이폰18');
    await store.getState().addExclusionRule({
      targetKeyword: '아이폰18',
      targetDisplayLabel: '아이폰18',
      excludePhrase: '광고',
    });
    store.getState().setActiveKeywordFilter('아이폰18');

    expect(store.getState().dynamicArticlesByKey['ko:아이폰18']).toBeDefined();
    expect(store.getState().getTopKeywords(30)[0]).toMatchObject({
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      score: 3.0,
    });

    await store.getState().renameKeyword('아이폰18', 'iPhone 18 Pro');

    expect(store.getState().getTopKeywords(30)[0]).toMatchObject({
      keyword: 'iphone 18 pro',
      displayLabel: 'iPhone 18 Pro',
      score: 3.0,
    });
    expect(store.getState().activeKeywordFilter).toBe('iphone 18 pro');
    expect(store.getState().exclusionRules[0].targetKeyword).toBe('iphone 18 pro');
    expect(store.getState().exclusionRules[0].targetDisplayLabel).toBe('iPhone 18 Pro');
    expect(store.getState().dynamicArticlesByKey['ko:아이폰18']).toBeUndefined();
    expect(store.getState().dynamicArticlesByKey['en:iphone 18 pro']).toBeDefined();

    await store.getState().adjustKeywordBoost('iphone 18 pro', 'iPhone 18 Pro', 2.0);
    expect(store.getState().getTopKeywords(30)[0].score).toBeCloseTo(5.0);

    await store.getState().adjustKeywordBoost('iphone 18 pro', 'iPhone 18 Pro', -1.5);
    expect(store.getState().getTopKeywords(30)[0].score).toBeCloseTo(3.5);

    await store.getState().deleteKeyword('iphone 18 pro');
    expect(store.getState().getTopKeywords(30)).toHaveLength(0);
    expect(store.getState().activeKeywordFilter).toBeNull();
    expect(store.getState().dynamicArticlesByKey['en:iphone 18 pro']).toBeUndefined();
    expect(await repo.getEvents()).toHaveLength(0);
  });

  it('supports reversible bookmark/like toggles, instant setHalfLifeDays persistence, and bookmark category filtering', async () => {
    const repo = new MemoryRepository();
    const article = makeArticle({
      id: 'art-1',
      title: 'TypeScript 7 released',
      language: 'en',
      category: 'tech',
      keywords: ['TypeScript'],
    });
    const scienceArticle = makeArticle({
      id: 'art-2',
      title: 'Prime gap breakthrough',
      language: 'en',
      category: 'math',
      source: 'quanta',
      keywords: ['Primes'],
    });

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([article, scienceArticle]));
      }
      return jsonResponse(makeSearchResponse(url.searchParams.get('q') ?? '', 'en', []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    await store.getState().toggleLike(article);
    expect(store.getState().isArticleLiked('art-1')).toBe(true);
    expect(store.getState().getTopKeywords(10)[0]).toMatchObject({
      keyword: 'typescript',
      score: 2.5,
    });

    await store.getState().toggleBookmark(article);
    expect(store.getState().isArticleBookmarked('art-1')).toBe(true);
    expect(store.getState().getTopKeywords(10)[0].score).toBeCloseTo(5.0);
    expect(await repo.getBookmarks()).toHaveLength(1);

    // Bookmarks view
    store.getState().setSelectedCategory('bookmarks');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toEqual(['art-1']);

    // Tech-science filter
    store.getState().setSelectedCategory('tech-science');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toEqual(['art-1', 'art-2']);

    // Reverse toggles
    await store.getState().toggleLike(article);
    expect(store.getState().isArticleLiked('art-1')).toBe(false);
    expect(store.getState().getTopKeywords(10)[0].score).toBeCloseTo(2.5);

    await store.getState().toggleBookmark(article);
    expect(store.getState().isArticleBookmarked('art-1')).toBe(false);
    expect(store.getState().getTopKeywords(10)).toHaveLength(0);
    expect(await repo.getBookmarks()).toHaveLength(0);

    // Half-life clamping & persistence
    await store.getState().setHalfLifeDays(30);
    expect(store.getState().settings.halfLifeDays).toBe(30);
    expect((await repo.getSettings()).halfLifeDays).toBe(30);

    await store.getState().setHalfLifeDays(99);
    expect(store.getState().settings.halfLifeDays).toBe(35);
    expect((await repo.getSettings()).halfLifeDays).toBe(35);
  });

  it('respects 5-minute dynamic client TTL, bypasses on refreshAllFeeds, and supports pin/mute/unmute/resetHistory', async () => {
    const repo = new MemoryRepository();
    let currentNow = BASE_NOW;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      const q = url.searchParams.get('q') ?? '';
      const lang = (url.searchParams.get('lang') ?? 'en') as 'ko' | 'en';
      return jsonResponse(makeSearchResponse(q, lang, []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => currentNow });
    await store.getState().hydrate();
    await store.getState().togglePinKeyword('Riemann', 'Riemann');

    const countSearchCalls = () =>
      fetcher.mock.calls.filter(
        ([input]) =>
          new URL(toUrlString(input), 'http://localhost').pathname === '/api/feeds/search'
      ).length;

    expect(countSearchCalls()).toBe(1);
    expect(store.getState().getTopKeywords(10)[0]).toMatchObject({
      keyword: 'riemann',
      status: 'pinned',
    });

    // Within 5-minute TTL -> no refetch
    currentNow += 4 * 60_000;
    await store.getState().syncDynamicFeeds(false);
    expect(countSearchCalls()).toBe(1);

    // Explicit refreshAllFeeds bypasses cache
    await store.getState().refreshAllFeeds();
    expect(countSearchCalls()).toBe(2);
    const lastDefaultCall = toUrlString(
      fetcher.mock.calls.findLast(
        ([input]) =>
          new URL(toUrlString(input), 'http://localhost').pathname === '/api/feeds/default'
      )![0]
    );
    expect(lastDefaultCall).toContain('refresh=1');

    // After 5-minute TTL expires -> refetches
    currentNow += 5 * 60_000;
    await store.getState().syncDynamicFeeds(false);
    expect(countSearchCalls()).toBe(3);

    // Mute and unmute
    await store.getState().muteKeyword('riemann', 'Riemann');
    expect(store.getState().getTopKeywords(10)).toHaveLength(0);

    await store.getState().unmuteKeyword('riemann');
    expect(store.getState().rules.find((r) => r.keyword === 'riemann')).toBeUndefined();

    // Add manual keyword then resetHistory clears events and dynamic cache
    await store.getState().addManualKeyword('Rust');
    expect(store.getState().events).toHaveLength(1);
    expect(store.getState().dynamicArticlesByKey['en:rust']).toBeDefined();

    await store.getState().resetHistory();
    expect(store.getState().events).toEqual([]);
    expect(store.getState().dynamicArticlesByKey).toEqual({});
    expect(await repo.getEvents()).toEqual([]);
  });

  it('bookmarks category bypasses dismissedArticleIds, exclusionRules, and negativeAffinities', async () => {
    const repo = new MemoryRepository();
    const article = makeArticle({
      id: 'bm-1',
      title: '코인 주가 전망 분석',
      keywords: ['코인', '주가'],
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([article]));
      }
      return jsonResponse(makeSearchResponse(url.searchParams.get('q') ?? '', 'ko', []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();
    await store.getState().toggleBookmark(article);
    await store.getState().dismissArticle(article, { excludePhrase: '주가' });
    // Quick exclusion skips dislike; push net affinity strictly negative with 3 plain dismisses (+2.5 - 4.5 = -2.0)
    await store.getState().dismissArticle(article);
    await store.getState().dismissArticle(article);
    await store.getState().dismissArticle(article);
    expect(store.getState().negativeAffinities['코인']).toBe(-2);

    // Hidden from normal feed
    store.getState().setSelectedCategory('all');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).not.toContain('bm-1');

    // Still visible inside bookmarks view
    store.getState().setSelectedCategory('bookmarks');
    expect(
      store
        .getState()
        .getVisibleArticles()
        .map((a) => a.id)
    ).toEqual(['bm-1']);
  });

  it('invalidates stale in-flight dynamic fetches on deleteKeyword and accepts re-added keyword fetch', async () => {
    const repo = new MemoryRepository();
    const firstFetch = createDeferred<Response>();
    const secondFetch = createDeferred<Response>();
    let searchAttempt = 0;

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      searchAttempt += 1;
      if (searchAttempt === 1) {
        return firstFetch.promise;
      }
      return secondFetch.promise;
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    const addFirstPromise = store.getState().addManualKeyword('아이폰18');
    await vi.waitFor(() => {
      expect(searchAttempt).toBe(1);
      expect(store.getState().activeDynamicQueries).toEqual(['아이폰18']);
    });

    // Delete keyword while first fetch is still in-flight -> label clears immediately
    await store.getState().deleteKeyword('아이폰18');
    expect(store.getState().activeDynamicQueries).toEqual([]);

    // Re-add same keyword while first fetch is STILL pending -> triggers a second fetch
    const addSecondPromise = store.getState().addManualKeyword('아이폰18');
    await vi.waitFor(() => {
      expect(searchAttempt).toBe(2);
      expect(store.getState().activeDynamicQueries).toEqual(['아이폰18']);
    });

    // Resolve stale first fetch -> result discarded, second fetch still marked active
    firstFetch.resolve(
      jsonResponse(
        makeSearchResponse('아이폰18', 'ko', [
          makeArticle({ id: 'stale-article', title: 'Stale', keywords: ['아이폰18'] }),
        ])
      )
    );
    await addFirstPromise;

    expect(store.getState().dynamicArticlesByKey['ko:아이폰18']).toBeUndefined();
    expect(store.getState().activeDynamicQueries).toEqual(['아이폰18']);

    // Resolve second fetch -> fresh result populates cache and clears activeDynamicQueries
    secondFetch.resolve(
      jsonResponse(
        makeSearchResponse('아이폰18', 'ko', [
          makeArticle({ id: 'fresh-article', title: 'Fresh', keywords: ['아이폰18'] }),
        ])
      )
    );
    await addSecondPromise;

    expect(store.getState().dynamicArticlesByKey['ko:아이폰18']?.articles.map((a) => a.id)).toEqual(
      ['fresh-article']
    );
    expect(store.getState().activeDynamicQueries).toEqual([]);
  });

  it('guards loadDefaultFeeds against out-of-order responses and preserves cached dynamic buckets on partial failure', async () => {
    const repo = new MemoryRepository();
    const slowDefault = createDeferred<Response>();
    const fastDefault = createDeferred<Response>();
    let defaultCall = 0;
    let shouldFailSearch = false;

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        defaultCall += 1;
        return defaultCall === 1 ? slowDefault.promise : fastDefault.promise;
      }
      if (shouldFailSearch) {
        return jsonResponse({ error: 'Upstream failure' }, 502);
      }
      const q = url.searchParams.get('q') ?? '';
      const lang = (url.searchParams.get('lang') ?? 'en') as 'ko' | 'en';
      return jsonResponse(
        makeSearchResponse(q, lang, [
          makeArticle({
            id: 'cached-rust',
            title: 'Rust news',
            language: 'en',
            keywords: ['Rust'],
          }),
        ])
      );
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });

    const req1 = store.getState().loadDefaultFeeds(false);
    const req2 = store.getState().loadDefaultFeeds(true);

    // Newer response arrives first
    fastDefault.resolve(
      jsonResponse(makeDefaultResponse([makeArticle({ id: 'new-def', title: 'Fresh default' })]))
    );
    await req2;
    expect(store.getState().defaultArticles.map((a) => a.id)).toEqual(['new-def']);
    expect(store.getState().isLoadingDefault).toBe(false);

    // Older response fails later -> must NOT overwrite fresh articles or set error
    slowDefault.resolve(jsonResponse({ error: 'Old timeout' }, 504));
    await req1;
    expect(store.getState().defaultArticles.map((a) => a.id)).toEqual(['new-def']);
    expect(store.getState().defaultError).toBeNull();

    // Seed cached dynamic bucket, then force failing bypass refresh -> cache preserved
    await store.getState().addManualKeyword('Rust');
    expect(store.getState().dynamicArticlesByKey['en:rust']?.articles.map((a) => a.id)).toEqual([
      'cached-rust',
    ]);

    shouldFailSearch = true;
    await store.getState().syncDynamicFeeds(true);
    expect(store.getState().dynamicArticlesByKey['en:rust']?.articles.map((a) => a.id)).toEqual([
      'cached-rust',
    ]);
    expect(store.getState().activeDynamicQueries).toEqual([]);
  });

  it('serializes rapid concurrent click, like, and bookmark mutations without TOCTOU races', async () => {
    const repo = new MemoryRepository();
    const article = makeArticle({
      id: 'race-1',
      title: 'Concurrency test article',
      language: 'en',
      keywords: ['Concurrency'],
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([article]));
      }
      return jsonResponse(makeSearchResponse(url.searchParams.get('q') ?? '', 'en', []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    // Rapid double-click records exactly 1 click event
    await Promise.all([
      store.getState().recordArticleClick(article),
      store.getState().recordArticleClick(article),
    ]);
    const clickEvents = (await repo.getEvents()).filter((e) => e.type === 'click');
    expect(clickEvents).toHaveLength(1);

    // Rapid double-toggle on like ends unliked
    await Promise.all([store.getState().toggleLike(article), store.getState().toggleLike(article)]);
    expect(store.getState().isArticleLiked('race-1')).toBe(false);
    expect((await repo.getEvents()).filter((e) => e.type === 'like')).toHaveLength(0);

    // Rapid double-toggle on bookmark ends unbookmarked
    await Promise.all([
      store.getState().toggleBookmark(article),
      store.getState().toggleBookmark(article),
    ]);
    expect(store.getState().isArticleBookmarked('race-1')).toBe(false);
    expect(await repo.getBookmarks()).toHaveLength(0);
    expect((await repo.getEvents()).filter((e) => e.type === 'bookmark')).toHaveLength(0);
  });

  it('falls back to extractKeywords on empty article.keywords and keeps pinned rules on unmuteKeyword', async () => {
    const repo = new MemoryRepository();
    const keywordless = makeArticle({
      id: 'empty-kw',
      title: 'GPT-5 benchmark beats previous models',
      language: 'en',
      keywords: [],
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([keywordless]));
      }
      return jsonResponse(makeSearchResponse(url.searchParams.get('q') ?? '', 'en', []));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    await store.getState().recordArticleClick(keywordless);
    const clickEvent = store.getState().events.find((e) => e.articleId === 'empty-kw');
    expect(clickEvent?.keywords.length).toBeGreaterThan(0);
    expect(clickEvent?.keywords.some((kw) => kw.toLowerCase() === 'gpt-5')).toBe(true);

    // unmuteKeyword must NOT delete a pinned rule
    await store.getState().togglePinKeyword('Riemann', 'Riemann');
    expect(store.getState().rules.find((r) => r.keyword === 'riemann')?.status).toBe('pinned');

    await store.getState().unmuteKeyword('riemann');
    expect(store.getState().rules.find((r) => r.keyword === 'riemann')?.status).toBe('pinned');
  });

  it('deduplicates concurrent hydrate calls (StrictMode mount safety)', async () => {
    const repo = new MemoryRepository();
    const getEventsSpy = vi.spyOn(repo, 'getEvents');
    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(makeDefaultResponse([])));

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });

    await Promise.all([store.getState().hydrate(), store.getState().hydrate()]);
    await store.getState().hydrate();

    expect(getEventsSpy).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('progressively enriches visible articles without duplicate requests per session', async () => {
    const repo = new MemoryRepository();
    const needsMeta = makeArticle({
      id: 'rss-no-img',
      title: '전자신문 반도체 신기술',
      summary: '',
      url: 'https://www.etnews.com/202612210001',
      source: 'korean-rss',
      sourceLabel: '전자신문',
    });
    const wrapperArticle = makeArticle({
      id: 'gn-wrapper',
      title: '구글 뉴스 래퍼 기사',
      summary: '',
      url: 'https://news.google.com/rss/articles/abc',
      source: 'google-news-ko',
    });

    let enrichCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([needsMeta, wrapperArticle]));
      }
      if (url.pathname === '/api/articles/enrich') {
        enrichCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          articles: Array<{ id: string }>;
        };
        expect(body.articles.map((a) => a.id)).toEqual(['rss-no-img']);
        return jsonResponse({
          enriched: {
            'rss-no-img': {
              imageUrl: 'https://cdn.etnews.com/thumb.jpg',
              summary: '원문에서 보강된 핵심 리드문 요약입니다.',
            },
          },
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    const visible = store.getState().getVisibleArticles();
    await store.getState().enrichVisibleArticles(visible);
    // Calling again for same IDs must not re-fetch
    await store.getState().enrichVisibleArticles(visible);

    expect(enrichCalls).toBe(1);
    const updated = store.getState().defaultArticles.find((a) => a.id === 'rss-no-img');
    expect(updated?.imageUrl).toBe('https://cdn.etnews.com/thumb.jpg');
    expect(updated?.summary).toBe('원문에서 보강된 핵심 리드문 요약입니다.');
  });

  it('recovers cleanly from server 401 AuthRequiredError by marking sessionExpired without throwing', async () => {
    const repo = new MemoryRepository();
    vi.spyOn(repo, 'saveSettings').mockRejectedValueOnce(new AuthRequiredError());
    const fetcher = vi.fn<typeof fetch>(async () => jsonResponse(makeDefaultResponse([])));

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    await expect(store.getState().setColorTheme('ocean')).resolves.toBeUndefined();
    expect(store.getState().isAuthenticated).toBe(false);
    expect(store.getState().sessionExpired).toBe(true);
    expect(store.getState().currentUser).toBeNull();
  });

  it('clears user state and offline cache on logout', async () => {
    const repo = new MemoryRepository();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/auth/logout') {
        return jsonResponse({ ok: true, authenticated: false, user: null });
      }
      return jsonResponse(makeDefaultResponse([makeArticle({ id: 'a1', title: 'Private feed' })]));
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    store.getState().setCurrentUser({
      id: 'u1',
      username: 'madgf',
      email: 'zebra0303@gmail.com',
      role: 'admin',
      mustChangePassword: false,
      hasPassword: true,
      hasGoogleLinked: false,
      createdAt: BASE_NOW,
    });
    await store.getState().hydrate();
    expect(store.getState().defaultArticles).toHaveLength(1);

    await store.getState().logout();
    expect(store.getState().currentUser).toBeNull();
    expect(store.getState().isAuthenticated).toBe(false);
    expect(store.getState().defaultArticles).toHaveLength(0);
    expect(store.getState().events).toHaveLength(0);
  });

  it('boosts the boolean expression and distinct topics without boosting plain expression terms on click and AI refinement', async () => {
    const repo = new MemoryRepository();
    const expr = '구글 -매수 -매도 -주식';
    const googleArticle = makeArticle({
      id: 'google-deepmind-1',
      title: '구글 딥마인드 차세대 추론 모델 공개',
      summary: '구글이 신규 연구 성과를 발표했다.',
      url: 'https://example.com/google-deepmind-1',
      keywords: ['구글', '구글 딥마인드'],
      originKeyword: expr,
    });

    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      if (url.pathname === '/api/feeds/search') {
        return jsonResponse(makeSearchResponse(expr, 'ko', [googleArticle]));
      }
      if (url.pathname === '/api/keywords/extract') {
        return jsonResponse({
          keywords: ['구글', '구글 딥마인드', '제미나이'],
          source: 'gemini',
        });
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();
    await store.getState().addManualKeyword(expr);

    // Click the article fetched by "구글 -매수 -매도 -주식"
    await store.getState().recordArticleClick(googleArticle);

    // Wait for background AI keyword refinement microtasks to finish
    await new Promise((resolve) => setTimeout(resolve, 25));

    const scores = store.getState().keywordScores;
    const byKey = new Map(scores.map((s) => [s.keyword, s]));

    // Expression score increased from 3.0 (manual_boost) to 4.0 (+1.0 click)
    expect(byKey.get(expr)?.score).toBeCloseTo(4.0, 5);
    // Distinct compound topics still gain score
    expect(byKey.get('구글 딥마인드')?.score).toBeCloseTo(1.0, 5);
    expect(byKey.get('제미나이')?.score).toBeCloseTo(1.0, 5);
    // Unfiltered plain "구글" must NOT be boosted or created!
    expect(byKey.has('구글')).toBe(false);
  });

  it('never double-scores an already-read article after reload or from a stale second browser', async () => {
    const sharedRepo = new MemoryRepository();
    const article = makeArticle({
      id: 'read-once-art',
      title: '양자컴퓨터 신기술 발표',
      keywords: ['양자컴퓨터'],
    });
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(toUrlString(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([article]));
      }
      return jsonResponse(makeSearchResponse(url.searchParams.get('q') ?? '', 'ko', []));
    });

    // Simulate two browsers opened before either clicks the article
    const browserA = createNewsStore({ repository: sharedRepo, fetcher, now: () => BASE_NOW });
    const browserB = createNewsStore({
      repository: sharedRepo,
      fetcher,
      now: () => BASE_NOW + 120_000,
    });
    await Promise.all([browserA.getState().hydrate(), browserB.getState().hydrate()]);

    // Browser A reads the article -> +1.0 recorded once
    await browserA.getState().recordArticleClick(article);
    expect((await sharedRepo.getEvents()).filter((e) => e.type === 'click')).toHaveLength(1);
    expect(
      browserA.getState().keywordScores.find((k) => k.keyword === '양자컴퓨터')?.score
    ).toBeCloseTo(1.0, 5);

    // Stale Browser B (has not refreshed yet) clicks the same article -> server/repo rejects duplicate
    await browserB.getState().recordArticleClick(article);
    expect((await sharedRepo.getEvents()).filter((e) => e.type === 'click')).toHaveLength(1);
    expect(browserB.getState().isArticleRead(article.id)).toBe(true);

    // Reloading into Browser C (hydrated from sharedRepo) and re-clicking also adds zero score
    const browserC = createNewsStore({
      repository: sharedRepo,
      fetcher,
      now: () => BASE_NOW + 300_000,
    });
    await browserC.getState().hydrate();
    expect(browserC.getState().isArticleRead(article.id)).toBe(true);
    await browserC.getState().recordArticleClick(article);
    expect((await sharedRepo.getEvents()).filter((e) => e.type === 'click')).toHaveLength(1);
    expect(browserC.getState().events).toHaveLength(1);
  });
});
