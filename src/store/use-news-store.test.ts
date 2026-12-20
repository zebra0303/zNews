import { describe, expect, it, vi } from 'vitest';
import type {
  Article,
  DefaultFeedsResponse,
  SearchFeedsResponse,
} from '@/domain/types';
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
    expect(store.getState().getVisibleArticles().map((a) => a.id)).toEqual([
      'dyn-iphone-1',
      'def-iphone',
    ]);
    store.getState().setSelectedCategory('all');
    store.getState().setSelectedLanguage('en');
    expect(store.getState().getVisibleArticles().map((a) => a.id)).toEqual(['def-general']);
    store.getState().setSelectedLanguage('all');

    // Duplicate click within 60 seconds should be ignored
    const eventCountBefore = store.getState().events.length;
    currentNow += 59_999;
    await store.getState().recordArticleClick(defaultArticles[1]);
    expect(store.getState().events.length).toBe(eventCountBefore);

    // Click at exactly 60 seconds later should be recorded
    currentNow += 1;
    await store.getState().recordArticleClick(defaultArticles[1]);
    expect(store.getState().events.length).toBe(eventCountBefore + 1);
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

    const visibleIds = state.getVisibleArticles().map((a) => a.id).sort();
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

  it('dismissArticle hides the article, applies -1.5 negative affinity, and supports quickExclusion & clear', async () => {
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
    const reactArticle = makeArticle({
      id: 'react-1',
      title: 'React 20 발표',
      keywords: ['React'],
    });
    const rumorArticle = makeArticle({
      id: 'rumor-1',
      title: '삼성 갤럭시 찌라시 요약',
      keywords: ['갤럭시'],
    });

    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse(makeDefaultResponse([coinA, coinB, reactArticle, rumorArticle]))
    );

    const store = createNewsStore({ repository: repo, fetcher, now: () => BASE_NOW });
    await store.getState().hydrate();

    await store.getState().dismissArticle(coinA, { excludePhrase: '찌라시' });

    const state = store.getState();
    expect(state.dismissedArticleIds).toContain('coin-1');
    expect(state.negativeAffinities['코인']).toBe(-1.5);
    expect(state.exclusionRules).toHaveLength(1);
    expect(state.exclusionRules[0].excludePhrase).toBe('찌라시');

    // coin-1 dismissed, coin-2 suppressed by -1.5 negative affinity, rumor-1 excluded by quick phrase
    const visibleIds = state.getVisibleArticles().map((a) => a.id);
    expect(visibleIds).toEqual(['react-1']);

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

    const visibleIds = store.getState().getVisibleArticles().map((a) => a.id);
    expect(visibleIds).not.toContain('apple-stock');
    expect(visibleIds).toContain('apple-iphone');
    expect(visibleIds).toContain('nvidia-stock');

    const ruleId = store.getState().exclusionRules[0].id;
    await store.getState().deleteExclusionRule(ruleId);
    expect(store.getState().exclusionRules).toHaveLength(0);
    expect(store.getState().getVisibleArticles().map((a) => a.id)).toContain('apple-stock');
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
    expect(store.getState().getVisibleArticles().map((a) => a.id)).toEqual(['art-1']);

    // Science-math filter
    store.getState().setSelectedCategory('science-math');
    expect(store.getState().getVisibleArticles().map((a) => a.id)).toEqual(['art-2']);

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
      fetcher.mock.calls.filter(([input]) =>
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
      fetcher.mock.calls.findLast(([input]) =>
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
});
