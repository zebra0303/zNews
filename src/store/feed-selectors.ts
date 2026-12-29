import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { rankAndBlendArticles } from '@/domain/scoring/feed-ranker';
import { selectDynamicQuerySpecs } from '@/domain/scoring/time-decay';
import type {
  Article,
  BookmarkedArticle,
  ExclusionRule,
  FeedCategoryFilter,
  FeedLanguageFilter,
  FeedSortOrder,
  KeywordScore,
  OfflineArticleRecord,
  RankedArticle,
  UserSettings,
} from '@/domain/types';
import { matchesKeywordFilter, matchesLanguage, matchesSearchQuery } from './store-helpers';

export interface RankedFeedInput {
  defaultArticles: Article[];
  dynamicArticlesByKey: Record<string, { articles: Article[]; fetchedAt: number }>;
  keywordScores: KeywordScore[];
  settings: UserSettings;
  selectedLanguage: FeedLanguageFilter;
  exclusionRules: ExclusionRule[];
  dismissedArticleIds: string[];
  negativeAffinities: Record<string, number>;
  nowMs?: number;
}

export interface RankedFeedResult {
  ranked: RankedArticle[];
  activeOriginKeywords: Set<string>;
}

export interface VisibleFeedFilterInput {
  rankedFeed: RankedFeedResult;
  bookmarks: BookmarkedArticle[];
  offlineArticlesById: Record<string, OfflineArticleRecord>;
  selectedCategory: FeedCategoryFilter;
  selectedLanguage: FeedLanguageFilter;
  selectedSortOrder: FeedSortOrder;
  activeKeywordFilter: string | null;
  searchQuery: string;
}

function toUnrankedArticle(article: Article): RankedArticle {
  return {
    ...article,
    matchedKeywords: [],
    interestScore: 0,
    freshnessScore: 0,
    finalScore: 0,
  };
}

/**
 * Stage 1 (expensive): Deduplicates, filters exclusions, scores keyword affinities,
 * and blends default + active dynamic feeds. Only re-run when feed data, scores, or rules change.
 */
export function computeRankedFeed(input: RankedFeedInput): RankedFeedResult {
  const activeSpecs = selectDynamicQuerySpecs(
    input.keywordScores,
    input.settings.maxDynamicKeywords,
    input.selectedLanguage
  );
  const activeOriginKeywords = new Set<string>(activeSpecs.map((spec) => spec.keyword));

  const dynamicArticles: Article[] = [];
  for (const spec of activeSpecs) {
    const entry = input.dynamicArticlesByKey[spec.queryKey];
    if (entry) {
      dynamicArticles.push(...entry.articles);
    }
  }

  const ranked = rankAndBlendArticles(
    [...input.defaultArticles, ...dynamicArticles],
    input.keywordScores,
    activeOriginKeywords,
    input.nowMs ?? Date.now(),
    {
      exclusionRules: input.exclusionRules,
      dismissedArticleIds: new Set(input.dismissedArticleIds),
      negativeAffinities: new Map(Object.entries(input.negativeAffinities)),
      activeScores: input.keywordScores,
    }
  );

  return { ranked, activeOriginKeywords };
}

/**
 * Stage 2 (fast O(N)): Applies view-only category, language, keyword, search, and sort filters
 * without re-running `rankAndBlendArticles`.
 */
export function selectVisibleArticles(input: VisibleFeedFilterInput): RankedArticle[] {
  const {
    rankedFeed,
    bookmarks,
    offlineArticlesById,
    selectedCategory,
    selectedLanguage,
    selectedSortOrder,
    activeKeywordFilter,
    searchQuery,
  } = input;

  if (selectedCategory === 'bookmarks') {
    return bookmarks
      .map((bookmark) => toUnrankedArticle(bookmark.article))
      .filter(
        (article) =>
          matchesLanguage(article, selectedLanguage) &&
          matchesKeywordFilter(article, activeKeywordFilter) &&
          matchesSearchQuery(article, searchQuery)
      );
  }

  if (selectedCategory === 'offline') {
    return Object.values(offlineArticlesById)
      .sort((a, b) => b.savedAt - a.savedAt)
      .map((record) => toUnrankedArticle(record.article))
      .filter(
        (article) =>
          matchesLanguage(article, selectedLanguage) &&
          matchesKeywordFilter(article, activeKeywordFilter) &&
          matchesSearchQuery(article, searchQuery)
      );
  }

  const { ranked, activeOriginKeywords } = rankedFeed;
  const filtered = ranked.filter((article) => {
    if (!matchesLanguage(article, selectedLanguage)) {
      return false;
    }
    if (selectedCategory === 'personalized') {
      const normOrigin = article.originKeyword ? normalizeKeyword(article.originKeyword) : '';
      const hasActiveOrigin = Boolean(normOrigin && activeOriginKeywords.has(normOrigin));
      if (article.interestScore <= 0 && !hasActiveOrigin) {
        return false;
      }
    } else if (selectedCategory === 'general') {
      if (article.category !== 'general') {
        return false;
      }
    } else if (selectedCategory === 'economy') {
      if (article.category !== 'economy') {
        return false;
      }
    } else if (selectedCategory === 'world') {
      if (article.category !== 'world') {
        return false;
      }
    } else if (selectedCategory === 'tech-science') {
      if (
        article.category !== 'tech' &&
        article.category !== 'science' &&
        article.category !== 'math'
      ) {
        return false;
      }
    } else if (selectedCategory === 'culture-sports') {
      if (article.category !== 'culture' && article.category !== 'sports') {
        return false;
      }
    }
    return (
      matchesKeywordFilter(article, activeKeywordFilter) && matchesSearchQuery(article, searchQuery)
    );
  });

  if (selectedSortOrder === 'latest') {
    return [...filtered].sort((a, b) => {
      const timeA = Date.parse(a.publishedAt);
      const timeB = Date.parse(b.publishedAt);
      const safeA = Number.isFinite(timeA) ? timeA : 0;
      const safeB = Number.isFinite(timeB) ? timeB : 0;
      return safeB - safeA || b.finalScore - a.finalScore;
    });
  }

  return filtered;
}
