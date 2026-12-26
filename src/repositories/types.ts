import type {
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '../domain/types';
import { DEFAULT_HALF_LIFE_DAYS, DEFAULT_MAX_DYNAMIC_KEYWORDS } from '../domain/scoring/time-decay';

export const DEFAULT_USER_SETTINGS: UserSettings = {
  halfLifeDays: DEFAULT_HALF_LIFE_DAYS,
  maxDynamicKeywords: DEFAULT_MAX_DYNAMIC_KEYWORDS,
  onboardingCompleted: false,
};

export interface NewsStateSnapshot {
  events: InteractionEvent[];
  readArticleIds: string[];
  bookmarks: BookmarkedArticle[];
  rules: KeywordRule[];
  exclusionRules: ExclusionRule[];
  dismissedArticleIds: string[];
  settings: UserSettings;
}

export interface NewsRepository {
  getEvents(): Promise<InteractionEvent[]>;
  /**
   * Persists an interaction event.
   * Returns `false` if skipped as a duplicate (e.g. clicking an already-read article).
   */
  addEvent(event: InteractionEvent): Promise<boolean | void>;
  updateEventKeywords?(eventId: string, keywords: string[]): Promise<void>;
  removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void>;
  clearEvents(): Promise<void>;

  renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void>;
  deleteKeyword(keyword: string): Promise<void>;

  getBookmarks(): Promise<BookmarkedArticle[]>;
  saveBookmark(bookmark: BookmarkedArticle): Promise<void>;
  removeBookmark(articleId: string): Promise<void>;

  getKeywordRules(): Promise<KeywordRule[]>;
  upsertKeywordRule(rule: KeywordRule): Promise<void>;
  deleteKeywordRule(keyword: string): Promise<void>;

  getExclusionRules(): Promise<ExclusionRule[]>;
  addExclusionRule(rule: ExclusionRule): Promise<void>;
  deleteExclusionRule(id: string): Promise<void>;

  getDismissedArticleIds(): Promise<string[]>;
  addDismissedArticleId(articleId: string): Promise<void>;
  clearDismissedArticleIds(): Promise<void>;

  getSettings(): Promise<UserSettings>;
  saveSettings(settings: UserSettings): Promise<void>;

  /** Optional single-round-trip hydration snapshot (used by server-backed HTTP repo). */
  getStateSnapshot?(): Promise<NewsStateSnapshot>;
  /** Optional one-time snapshot migration helper. */
  importSnapshot?(snapshot: NewsStateSnapshot): Promise<void>;
}
