import { describe, expect, it } from 'vitest';
import type { Article, OfflineArticleRecord } from '@/domain/types';
import { DEFAULT_USER_SETTINGS } from '@/repositories/types';
import { computeRankedFeed, selectVisibleArticles } from './feed-selectors';

const BASE_NOW = Date.parse('2026-12-27T09:00:00.000Z');

function makeArticle(overrides: Partial<Article> & Pick<Article, 'id' | 'title'>): Article {
  return {
    id: overrides.id,
    title: overrides.title,
    summary: overrides.summary ?? `${overrides.title} summary`,
    url: overrides.url ?? `https://example.com/${overrides.id}`,
    source: overrides.source ?? 'korean-rss',
    sourceLabel: overrides.sourceLabel ?? '전자신문',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'ko',
    publishedAt: overrides.publishedAt ?? new Date(BASE_NOW - 10 * 60_000).toISOString(),
    keywords: overrides.keywords ?? [],
    originKeyword: overrides.originKeyword,
  };
}

describe('2-stage feed selectors', () => {
  it('computes ranked feed once and filters cleanly by category, language, keyword, search, and latest sort', () => {
    const articles = [
      makeArticle({
        id: 'tech-old-high',
        title: 'AI 반도체 칩 혁신',
        category: 'tech',
        language: 'ko',
        keywords: ['AI'],
        publishedAt: new Date(BASE_NOW - 180 * 60_000).toISOString(),
      }),
      makeArticle({
        id: 'sci-new',
        title: 'Quantum Math Proof',
        category: 'math',
        language: 'en',
        keywords: ['Quantum'],
        publishedAt: new Date(BASE_NOW - 5 * 60_000).toISOString(),
      }),
      makeArticle({
        id: 'eco-1',
        title: '한국은행 금리 동결 전망',
        category: 'economy',
        language: 'ko',
        keywords: ['금리'],
        publishedAt: new Date(BASE_NOW - 15 * 60_000).toISOString(),
      }),
      makeArticle({
        id: 'world-1',
        title: 'UN Climate Summit Opens',
        category: 'world',
        language: 'en',
        keywords: ['Climate'],
        publishedAt: new Date(BASE_NOW - 20 * 60_000).toISOString(),
      }),
      makeArticle({
        id: 'sports-1',
        title: '프로야구 개막전 매진',
        category: 'sports',
        language: 'ko',
        keywords: ['프로야구'],
        publishedAt: new Date(BASE_NOW - 25 * 60_000).toISOString(),
      }),
    ];

    const rankedFeed = computeRankedFeed({
      defaultArticles: articles,
      dynamicArticlesByKey: {},
      keywordScores: [
        {
          keyword: 'ai',
          displayLabel: 'AI',
          score: 10,
          rawEventCount: 3,
          lastInteractedAt: BASE_NOW,
        },
      ],
      settings: DEFAULT_USER_SETTINGS,
      selectedLanguage: 'all',
      exclusionRules: [],
      dismissedArticleIds: [],
      negativeAffinities: {},
      nowMs: BASE_NOW,
    });

    // Recommended puts high-interest article first
    const recommended = selectVisibleArticles({
      rankedFeed,
      bookmarks: [],
      offlineArticlesById: {},
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
    });
    expect(recommended.map((a) => a.id)).toEqual([
      'tech-old-high',
      'sci-new',
      'eco-1',
      'world-1',
      'sports-1',
    ]);

    // Latest re-orders by publishedAt without re-running computeRankedFeed
    const latest = selectVisibleArticles({
      rankedFeed,
      bookmarks: [],
      offlineArticlesById: {},
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'latest',
      activeKeywordFilter: null,
      searchQuery: '',
    });
    expect(latest.map((a) => a.id)).toEqual([
      'sci-new',
      'eco-1',
      'world-1',
      'sports-1',
      'tech-old-high',
    ]);

    // Category + search filters reuse the exact same rankedFeed object
    const mathOnly = selectVisibleArticles({
      rankedFeed,
      bookmarks: [],
      offlineArticlesById: {},
      selectedCategory: 'tech-science',
      selectedLanguage: 'en',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: 'Quantum -Crypto',
    });
    expect(mathOnly.map((a) => a.id)).toEqual(['sci-new']);

    expect(
      selectVisibleArticles({
        rankedFeed,
        bookmarks: [],
        offlineArticlesById: {},
        selectedCategory: 'economy',
        selectedLanguage: 'all',
        selectedSortOrder: 'recommended',
        activeKeywordFilter: null,
        searchQuery: '',
      }).map((a) => a.id)
    ).toEqual(['eco-1']);

    expect(
      selectVisibleArticles({
        rankedFeed,
        bookmarks: [],
        offlineArticlesById: {},
        selectedCategory: 'world',
        selectedLanguage: 'all',
        selectedSortOrder: 'recommended',
        activeKeywordFilter: null,
        searchQuery: '',
      }).map((a) => a.id)
    ).toEqual(['world-1']);

    expect(
      selectVisibleArticles({
        rankedFeed,
        bookmarks: [],
        offlineArticlesById: {},
        selectedCategory: 'culture-sports',
        selectedLanguage: 'all',
        selectedSortOrder: 'recommended',
        activeKeywordFilter: null,
        searchQuery: '',
      }).map((a) => a.id)
    ).toEqual(['sports-1']);
  });

  it('serves bookmarks and offline views sorted by savedAt desc without relying on rankedFeed', () => {
    const a1 = makeArticle({ id: 'off-1', title: '오프라인 기사 1' });
    const a2 = makeArticle({ id: 'off-2', title: '오프라인 기사 2' });
    const offlineArticlesById: Record<string, OfflineArticleRecord> = {
      'off-1': {
        articleId: 'off-1',
        article: a1,
        paragraphs: ['p1'],
        fallbackOnly: false,
        savedAt: BASE_NOW - 60_000,
      },
      'off-2': {
        articleId: 'off-2',
        article: a2,
        paragraphs: ['p2'],
        fallbackOnly: false,
        savedAt: BASE_NOW,
      },
    };

    const offline = selectVisibleArticles({
      rankedFeed: { ranked: [], activeOriginKeywords: new Set() },
      bookmarks: [],
      offlineArticlesById,
      selectedCategory: 'offline',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
    });
    expect(offline.map((a) => a.id)).toEqual(['off-2', 'off-1']);
  });
});
