import type { ColorThemeId, ThemeMode } from './theme';

export type ArticleLanguage = 'ko' | 'en';

export type ArticleCategory =
  | 'general'
  | 'economy'
  | 'world'
  | 'tech'
  | 'science'
  | 'math'
  | 'culture'
  | 'sports'
  | 'personalized';

export type ArticleSource =
  | 'hn'
  | 'arxiv'
  | 'quanta'
  | 'google-news-ko'
  | 'google-news-en'
  | 'naver-news'
  | 'korean-rss'
  | 'global-rss';

export interface Article {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: ArticleSource;
  sourceLabel: string;
  category: ArticleCategory;
  language: ArticleLanguage;
  publishedAt: string;
  keywords: string[];
  originKeyword?: string;
  imageUrl?: string;
}

export type InteractionType = 'click' | 'bookmark' | 'like' | 'manual_boost' | 'dislike';

export interface InteractionEvent {
  id: string;
  articleId: string;
  keywords: string[];
  weight: number;
  type: InteractionType;
  timestamp: number;
}

export type KeywordRuleStatus = 'pinned' | 'muted';

export interface KeywordRule {
  keyword: string;
  displayLabel: string;
  status: KeywordRuleStatus;
  updatedAt: number;
}

export interface ExclusionRule {
  id: string;
  targetKeyword?: string;
  targetDisplayLabel?: string;
  excludePhrase: string;
  createdAt: number;
}

export type ExclusionReason =
  'dismissed' | 'global_phrase' | 'keyword_phrase' | 'negative_interest';

export interface BookmarkedArticle {
  articleId: string;
  article: Article;
  bookmarkedAt: number;
}

export interface OfflineArticleRecord {
  articleId: string;
  article: Article;
  paragraphs: string[];
  byline?: string;
  imageUrl?: string;
  fallbackOnly: boolean;
  savedAt: number;
}

export interface UserSettings {
  halfLifeDays: number;
  maxDynamicKeywords: number;
  onboardingCompleted: boolean;
  colorTheme?: ColorThemeId;
  themeMode?: ThemeMode;
}

export interface KeywordScore {
  keyword: string;
  displayLabel: string;
  score: number;
  rawEventCount: number;
  lastInteractedAt: number;
  status?: KeywordRuleStatus;
}

export interface RankedArticle extends Article {
  matchedKeywords: string[];
  interestScore: number;
  freshnessScore: number;
  finalScore: number;
}

export interface DynamicQuerySpec {
  keyword: string;
  displayLabel: string;
  lang: ArticleLanguage;
  queryKey: string;
}

export interface SourceStatus {
  ok: boolean;
  count: number;
  error?: string;
}

export interface DefaultFeedsResponse {
  articles: Article[];
  sourceStatuses: {
    hn: SourceStatus;
    arxiv: SourceStatus;
    quanta: SourceStatus;
    googleNewsKo: SourceStatus;
    googleNewsKoTop?: SourceStatus;
    googleNewsEnTop?: SourceStatus;
    koreanRss?: SourceStatus;
    globalRss?: SourceStatus;
  };
  fetchedAt: string;
}

export interface SearchFeedsResponse {
  query: string;
  lang: ArticleLanguage;
  articles: Article[];
  fetchedAt: string;
}

export type FeedCategoryFilter =
  | 'all'
  | 'personalized'
  | 'general'
  | 'economy'
  | 'world'
  | 'tech-science'
  | 'culture-sports'
  | 'bookmarks'
  | 'offline';

export type FeedLanguageFilter = 'all' | 'ko' | 'en';

export type FeedSortOrder = 'recommended' | 'latest';
