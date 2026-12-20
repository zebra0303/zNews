import type {
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '../domain/types';
import {
  DEFAULT_HALF_LIFE_DAYS,
  DEFAULT_MAX_DYNAMIC_KEYWORDS,
} from '../domain/scoring/time-decay';

export const DEFAULT_USER_SETTINGS: UserSettings = {
  halfLifeDays: DEFAULT_HALF_LIFE_DAYS,
  maxDynamicKeywords: DEFAULT_MAX_DYNAMIC_KEYWORDS,
  onboardingCompleted: false,
};

export interface NewsRepository {
  getEvents(): Promise<InteractionEvent[]>;
  addEvent(event: InteractionEvent): Promise<void>;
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
}
