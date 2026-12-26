import { normalizeKeyword } from '../domain/keywords/normalizer';
import type {
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '../domain/types';
import {
  migrateEventForDelete,
  migrateEventForRename,
  migrateExclusionRuleForRename,
  normalizeExclusionRule,
  normalizeKeywordRule,
  resolveRenamedKeywordRule,
  sanitizeSettings,
} from './helpers';
import { DEFAULT_USER_SETTINGS, type NewsRepository } from './types';

function cloneBookmark(bookmark: BookmarkedArticle): BookmarkedArticle {
  return {
    ...bookmark,
    article: {
      ...bookmark.article,
      keywords: [...bookmark.article.keywords],
    },
  };
}

/** In-memory NewsRepository implementation for SSR fallback and tests. */
export class MemoryRepository implements NewsRepository {
  private events = new Map<string, InteractionEvent>();
  private bookmarks = new Map<string, BookmarkedArticle>();
  private rules = new Map<string, KeywordRule>();
  private exclusionRules = new Map<string, ExclusionRule>();
  private dismissed = new Set<string>();
  private settings: UserSettings = { ...DEFAULT_USER_SETTINGS };

  async getEvents(): Promise<InteractionEvent[]> {
    return Array.from(this.events.values(), (event) => ({
      ...event,
      keywords: [...event.keywords],
    }));
  }

  async addEvent(event: InteractionEvent): Promise<boolean> {
    const isSinglePerArticleType =
      (event.type === 'click' && !event.articleId.startsWith('compacted:')) ||
      event.type === 'like' ||
      event.type === 'bookmark';

    if (isSinglePerArticleType) {
      for (const existing of this.events.values()) {
        if (existing.articleId === event.articleId && existing.type === event.type) {
          return false;
        }
      }
    }

    this.events.set(event.id, {
      ...event,
      keywords: [...event.keywords],
    });
    return true;
  }

  async updateEventKeywords(eventId: string, keywords: string[]): Promise<void> {
    const existing = this.events.get(eventId);
    if (!existing) return;
    this.events.set(eventId, {
      ...existing,
      keywords: [...keywords],
    });
  }

  async removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void> {
    for (const [id, event] of this.events.entries()) {
      if (event.articleId === articleId && event.type === type) {
        this.events.delete(id);
      }
    }
  }

  async clearEvents(): Promise<void> {
    this.events.clear();
  }

  async renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void> {
    const oldNorm = normalizeKeyword(oldKeyword);
    const newTrimmed = newDisplayLabel.trim();
    const newNorm = normalizeKeyword(newTrimmed);
    if (!oldNorm || !newNorm) {
      return;
    }

    for (const [id, event] of this.events.entries()) {
      const updated = migrateEventForRename(event, oldNorm, newNorm, newTrimmed);
      if (updated) {
        this.events.set(id, updated);
      }
    }

    const oldRule = this.rules.get(oldNorm);
    const migratedRule = resolveRenamedKeywordRule(
      oldRule,
      this.rules.get(newNorm),
      oldNorm,
      newNorm,
      newTrimmed
    );
    if (migratedRule) {
      if (oldNorm !== newNorm) {
        this.rules.delete(oldNorm);
      }
      this.rules.set(newNorm, migratedRule);
    }

    for (const [id, rule] of this.exclusionRules.entries()) {
      const updated = migrateExclusionRuleForRename(rule, oldNorm, newNorm, newTrimmed);
      if (updated) {
        this.exclusionRules.set(id, updated);
      }
    }
  }

  async deleteKeyword(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) {
      return;
    }

    for (const [id, event] of this.events.entries()) {
      const result = migrateEventForDelete(event, norm);
      if (result.action === 'delete') {
        this.events.delete(id);
      } else if (result.action === 'update') {
        this.events.set(id, result.event);
      }
    }

    this.rules.delete(norm);
  }

  async getBookmarks(): Promise<BookmarkedArticle[]> {
    return Array.from(this.bookmarks.values(), cloneBookmark).sort(
      (a, b) => b.bookmarkedAt - a.bookmarkedAt
    );
  }

  async saveBookmark(bookmark: BookmarkedArticle): Promise<void> {
    this.bookmarks.set(bookmark.articleId, cloneBookmark(bookmark));
  }

  async removeBookmark(articleId: string): Promise<void> {
    this.bookmarks.delete(articleId);
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    return Array.from(this.rules.values(), (rule) => ({ ...rule }));
  }

  async upsertKeywordRule(rule: KeywordRule): Promise<void> {
    const normalized = normalizeKeywordRule(rule);
    if (!normalized) {
      return;
    }
    this.rules.set(normalized.keyword, normalized);
  }

  async deleteKeywordRule(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) {
      return;
    }
    this.rules.delete(norm);
  }

  async getExclusionRules(): Promise<ExclusionRule[]> {
    return Array.from(this.exclusionRules.values(), (rule) => ({ ...rule })).sort(
      (a, b) => b.createdAt - a.createdAt
    );
  }

  async addExclusionRule(rule: ExclusionRule): Promise<void> {
    const normalized = normalizeExclusionRule(rule);
    this.exclusionRules.set(normalized.id, normalized);
  }

  async deleteExclusionRule(id: string): Promise<void> {
    this.exclusionRules.delete(id);
  }

  async getDismissedArticleIds(): Promise<string[]> {
    return Array.from(this.dismissed);
  }

  async addDismissedArticleId(articleId: string): Promise<void> {
    if (!articleId) {
      return;
    }
    this.dismissed.add(articleId);
  }

  async clearDismissedArticleIds(): Promise<void> {
    this.dismissed.clear();
  }

  async getSettings(): Promise<UserSettings> {
    return sanitizeSettings(this.settings);
  }

  async saveSettings(settings: UserSettings): Promise<void> {
    this.settings = sanitizeSettings(settings);
  }
}
