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
import type { NewsRepository } from './types';

const DEFAULT_DB_NAME = 'znews-db';
const DB_VERSION = 1;

const STORE_EVENTS = 'events';
const STORE_BOOKMARKS = 'bookmarks';
const STORE_RULES = 'rules';
const STORE_SETTINGS = 'settings';
const STORE_EXCLUSION_RULES = 'exclusionRules';
const STORE_DISMISSED = 'dismissed';

const SETTINGS_RECORD_KEY = 'user-settings';

interface SettingsRecord extends UserSettings {
  key: string;
}

interface DismissedRecord {
  articleId: string;
  dismissedAt: number;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** IndexedDB-backed NewsRepository implementation (`znews-db` v1). */
export class IndexedDBRepository implements NewsRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly dbName: string = DEFAULT_DB_NAME) {}

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is not available in this environment'));
    }

    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_EVENTS)) {
          const eventsStore = db.createObjectStore(STORE_EVENTS, { keyPath: 'id' });
          eventsStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
          const bookmarksStore = db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'articleId' });
          bookmarksStore.createIndex('bookmarkedAt', 'bookmarkedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_RULES)) {
          db.createObjectStore(STORE_RULES, { keyPath: 'keyword' });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_EXCLUSION_RULES)) {
          const exclusionStore = db.createObjectStore(STORE_EXCLUSION_RULES, { keyPath: 'id' });
          exclusionStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_DISMISSED)) {
          db.createObjectStore(STORE_DISMISSED, { keyPath: 'articleId' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        db.onclose = () => {
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error(`Failed to open IndexedDB database "${this.dbName}"`));
      };
    });

    this.dbPromise = promise;
    return promise;
  }

  async getEvents(): Promise<InteractionEvent[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EVENTS, 'readonly');
    return requestToPromise(
      tx.objectStore(STORE_EVENTS).getAll() as IDBRequest<InteractionEvent[]>
    );
  }

  async addEvent(event: InteractionEvent): Promise<boolean> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);

    const isSinglePerArticleType =
      (event.type === 'click' && !event.articleId.startsWith('compacted:')) ||
      event.type === 'like' ||
      event.type === 'bookmark';

    if (!isSinglePerArticleType) {
      store.put(event);
      await transactionDone(tx);
      return true;
    }

    let inserted = false;
    const req = store.getAll() as IDBRequest<InteractionEvent[]>;
    req.onsuccess = () => {
      const duplicate = req.result.some(
        (existing) => existing.articleId === event.articleId && existing.type === event.type
      );
      if (!duplicate) {
        store.put(event);
        inserted = true;
      }
    };
    await transactionDone(tx);
    return inserted;
  }

  async updateEventKeywords(eventId: string, keywords: string[]): Promise<void> {
    const cleaned = keywords.map((k) => k.trim()).filter((k) => k.length > 0);
    if (cleaned.length === 0) return;

    const db = await this.openDb();
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    const req = store.get(eventId) as IDBRequest<InteractionEvent | undefined>;

    req.onsuccess = () => {
      const existing = req.result;
      if (existing) {
        store.put({ ...existing, keywords: cleaned });
      }
    };

    await transactionDone(tx);
  }

  async removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    const req = store.getAll() as IDBRequest<InteractionEvent[]>;

    req.onsuccess = () => {
      for (const event of req.result) {
        if (event.articleId === articleId && event.type === type) {
          store.delete(event.id);
        }
      }
    };

    await transactionDone(tx);
  }

  async clearEvents(): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).clear();
    await transactionDone(tx);
  }

  async renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void> {
    const oldNorm = normalizeKeyword(oldKeyword);
    const newTrimmed = newDisplayLabel.trim();
    const newNorm = normalizeKeyword(newTrimmed);
    if (!oldNorm || !newNorm) {
      return;
    }

    const db = await this.openDb();
    const tx = db.transaction([STORE_EVENTS, STORE_RULES, STORE_EXCLUSION_RULES], 'readwrite');

    const eventsStore = tx.objectStore(STORE_EVENTS);
    const eventsReq = eventsStore.getAll() as IDBRequest<InteractionEvent[]>;
    eventsReq.onsuccess = () => {
      for (const event of eventsReq.result) {
        const updated = migrateEventForRename(event, oldNorm, newNorm, newTrimmed);
        if (updated) {
          eventsStore.put(updated);
        }
      }
    };

    const rulesStore = tx.objectStore(STORE_RULES);
    const oldRuleReq = rulesStore.get(oldNorm) as IDBRequest<KeywordRule | undefined>;
    oldRuleReq.onsuccess = () => {
      const oldRule = oldRuleReq.result;
      if (!oldRule) {
        return;
      }
      if (oldNorm === newNorm) {
        const migrated = resolveRenamedKeywordRule(
          oldRule,
          undefined,
          oldNorm,
          newNorm,
          newTrimmed
        );
        if (migrated) {
          rulesStore.put(migrated);
        }
        return;
      }
      const newRuleReq = rulesStore.get(newNorm) as IDBRequest<KeywordRule | undefined>;
      newRuleReq.onsuccess = () => {
        const migrated = resolveRenamedKeywordRule(
          oldRule,
          newRuleReq.result,
          oldNorm,
          newNorm,
          newTrimmed
        );
        rulesStore.delete(oldNorm);
        if (migrated) {
          rulesStore.put(migrated);
        }
      };
    };

    const exclusionStore = tx.objectStore(STORE_EXCLUSION_RULES);
    const exclusionReq = exclusionStore.getAll() as IDBRequest<ExclusionRule[]>;
    exclusionReq.onsuccess = () => {
      for (const rule of exclusionReq.result) {
        const updated = migrateExclusionRuleForRename(rule, oldNorm, newNorm, newTrimmed);
        if (updated) {
          exclusionStore.put(updated);
        }
      }
    };

    await transactionDone(tx);
  }

  async deleteKeyword(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) {
      return;
    }

    const db = await this.openDb();
    const tx = db.transaction([STORE_EVENTS, STORE_RULES], 'readwrite');

    const eventsStore = tx.objectStore(STORE_EVENTS);
    const eventsReq = eventsStore.getAll() as IDBRequest<InteractionEvent[]>;
    eventsReq.onsuccess = () => {
      for (const event of eventsReq.result) {
        const result = migrateEventForDelete(event, norm);
        if (result.action === 'delete') {
          eventsStore.delete(event.id);
        } else if (result.action === 'update') {
          eventsStore.put(result.event);
        }
      }
    };

    tx.objectStore(STORE_RULES).delete(norm);

    await transactionDone(tx);
  }

  async getBookmarks(): Promise<BookmarkedArticle[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
    const bookmarks = await requestToPromise(
      tx.objectStore(STORE_BOOKMARKS).getAll() as IDBRequest<BookmarkedArticle[]>
    );
    return bookmarks.sort((a, b) => b.bookmarkedAt - a.bookmarkedAt);
  }

  async saveBookmark(bookmark: BookmarkedArticle): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
    tx.objectStore(STORE_BOOKMARKS).put(bookmark);
    await transactionDone(tx);
  }

  async removeBookmark(articleId: string): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_BOOKMARKS, 'readwrite');
    tx.objectStore(STORE_BOOKMARKS).delete(articleId);
    await transactionDone(tx);
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_RULES, 'readonly');
    return requestToPromise(tx.objectStore(STORE_RULES).getAll() as IDBRequest<KeywordRule[]>);
  }

  async upsertKeywordRule(rule: KeywordRule): Promise<void> {
    const normalized = normalizeKeywordRule(rule);
    if (!normalized) {
      return;
    }
    const db = await this.openDb();
    const tx = db.transaction(STORE_RULES, 'readwrite');
    tx.objectStore(STORE_RULES).put(normalized);
    await transactionDone(tx);
  }

  async deleteKeywordRule(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) {
      return;
    }
    const db = await this.openDb();
    const tx = db.transaction(STORE_RULES, 'readwrite');
    tx.objectStore(STORE_RULES).delete(norm);
    await transactionDone(tx);
  }

  async getExclusionRules(): Promise<ExclusionRule[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EXCLUSION_RULES, 'readonly');
    const rules = await requestToPromise(
      tx.objectStore(STORE_EXCLUSION_RULES).getAll() as IDBRequest<ExclusionRule[]>
    );
    return rules.sort((a, b) => b.createdAt - a.createdAt);
  }

  async addExclusionRule(rule: ExclusionRule): Promise<void> {
    const normalized = normalizeExclusionRule(rule);
    const db = await this.openDb();
    const tx = db.transaction(STORE_EXCLUSION_RULES, 'readwrite');
    tx.objectStore(STORE_EXCLUSION_RULES).put(normalized);
    await transactionDone(tx);
  }

  async deleteExclusionRule(id: string): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_EXCLUSION_RULES, 'readwrite');
    tx.objectStore(STORE_EXCLUSION_RULES).delete(id);
    await transactionDone(tx);
  }

  async getDismissedArticleIds(): Promise<string[]> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_DISMISSED, 'readonly');
    const records = await requestToPromise(
      tx.objectStore(STORE_DISMISSED).getAll() as IDBRequest<DismissedRecord[]>
    );
    return records.map((record) => record.articleId);
  }

  async addDismissedArticleId(articleId: string): Promise<void> {
    if (!articleId) {
      return;
    }
    const db = await this.openDb();
    const tx = db.transaction(STORE_DISMISSED, 'readwrite');
    const record: DismissedRecord = {
      articleId,
      dismissedAt: Date.now(),
    };
    tx.objectStore(STORE_DISMISSED).put(record);
    await transactionDone(tx);
  }

  async clearDismissedArticleIds(): Promise<void> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_DISMISSED, 'readwrite');
    tx.objectStore(STORE_DISMISSED).clear();
    await transactionDone(tx);
  }

  async getSettings(): Promise<UserSettings> {
    const db = await this.openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const record = await requestToPromise(
      tx.objectStore(STORE_SETTINGS).get(SETTINGS_RECORD_KEY) as IDBRequest<
        SettingsRecord | undefined
      >
    );
    return sanitizeSettings(record);
  }

  async saveSettings(settings: UserSettings): Promise<void> {
    const sanitized = sanitizeSettings(settings);
    const db = await this.openDb();
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    const record: SettingsRecord = {
      key: SETTINGS_RECORD_KEY,
      ...sanitized,
    };
    tx.objectStore(STORE_SETTINGS).put(record);
    await transactionDone(tx);
  }
}
