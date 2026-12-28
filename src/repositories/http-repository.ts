import { ApiError, extractResponseError } from '@zebra/core';
import type {
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '@/domain/types';
import type { NewsRepository, NewsStateSnapshot } from './types';

// Extend @zebra/core ApiError so auth errors interoperate with shared error guards
export class AuthRequiredError extends ApiError {
  constructor(message = '관리자 로그인이 필요합니다.') {
    super(message, 401, { code: 'AUTH_REQUIRED' });
    this.name = 'AuthRequiredError';
  }
}

export class HttpNewsRepository implements NewsRepository {
  constructor(
    private readonly endpoint: string = '/api/state',
    private readonly fetcher: typeof fetch = (...args) => globalThis.fetch(...args)
  ) {}

  async getStateSnapshot(): Promise<NewsStateSnapshot> {
    const res = await this.fetcher(this.endpoint, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      const { message, details } = await extractResponseError(
        res,
        `State load failed (HTTP ${res.status})`
      );
      throw new ApiError(message, res.status, details);
    }
    return (await res.json()) as NewsStateSnapshot;
  }

  private async postMutation(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.fetcher(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      throw new AuthRequiredError();
    }
    if (!res.ok) {
      const { message, details } = await extractResponseError(
        res,
        `State mutation failed (HTTP ${res.status})`
      );
      throw new ApiError(message, res.status, details);
    }
    return (await res.json().catch(() => ({}))) as Record<string, unknown>;
  }

  async getEvents(): Promise<InteractionEvent[]> {
    return (await this.getStateSnapshot()).events;
  }

  async addEvent(event: InteractionEvent): Promise<boolean> {
    const body = await this.postMutation({ action: 'addEvent', event });
    return body.duplicate !== true;
  }

  async updateEventKeywords(eventId: string, keywords: string[]): Promise<void> {
    await this.postMutation({ action: 'updateEventKeywords', eventId, keywords });
  }

  async removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void> {
    await this.postMutation({ action: 'removeEventsByArticleAndType', articleId, type });
  }

  async clearEvents(): Promise<void> {
    await this.postMutation({ action: 'clearEvents' });
  }

  async renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void> {
    await this.postMutation({ action: 'renameKeyword', oldKeyword, newDisplayLabel });
  }

  async deleteKeyword(keyword: string): Promise<void> {
    await this.postMutation({ action: 'deleteKeyword', keyword });
  }

  async getBookmarks(): Promise<BookmarkedArticle[]> {
    return (await this.getStateSnapshot()).bookmarks;
  }

  async saveBookmark(bookmark: BookmarkedArticle): Promise<void> {
    await this.postMutation({ action: 'saveBookmark', bookmark });
  }

  async removeBookmark(articleId: string): Promise<void> {
    await this.postMutation({ action: 'removeBookmark', articleId });
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    return (await this.getStateSnapshot()).rules;
  }

  async upsertKeywordRule(rule: KeywordRule): Promise<void> {
    await this.postMutation({ action: 'upsertKeywordRule', rule });
  }

  async deleteKeywordRule(keyword: string): Promise<void> {
    await this.postMutation({ action: 'deleteKeywordRule', keyword });
  }

  async getExclusionRules(): Promise<ExclusionRule[]> {
    return (await this.getStateSnapshot()).exclusionRules;
  }

  async addExclusionRule(rule: ExclusionRule): Promise<void> {
    await this.postMutation({ action: 'addExclusionRule', rule });
  }

  async deleteExclusionRule(id: string): Promise<void> {
    await this.postMutation({ action: 'deleteExclusionRule', id });
  }

  async getDismissedArticleIds(): Promise<string[]> {
    return (await this.getStateSnapshot()).dismissedArticleIds;
  }

  async addDismissedArticleId(articleId: string): Promise<void> {
    await this.postMutation({ action: 'addDismissedArticleId', articleId });
  }

  async clearDismissedArticleIds(): Promise<void> {
    await this.postMutation({ action: 'clearDismissedArticleIds' });
  }

  async getSettings(): Promise<UserSettings> {
    return (await this.getStateSnapshot()).settings;
  }

  async saveSettings(settings: UserSettings): Promise<void> {
    await this.postMutation({ action: 'saveSettings', settings });
  }

  async importSnapshot(snapshot: NewsStateSnapshot): Promise<void> {
    await this.postMutation({ action: 'importSnapshot', snapshot });
  }
}
