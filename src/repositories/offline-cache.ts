import type { Article, DefaultFeedsResponse, OfflineArticleRecord } from '@/domain/types';
import type { NewsStateSnapshot } from './types';

export interface CachedFeedSnapshot {
  defaultArticles: Article[];
  dynamicArticlesByKey: Record<string, { articles: Article[]; fetchedAt: number }>;
  sourceStatuses: DefaultFeedsResponse['sourceStatuses'] | null;
  savedAt: number;
}

export interface OfflineCacheStore {
  getFeedSnapshot(): Promise<CachedFeedSnapshot | null>;
  saveFeedSnapshot(snapshot: CachedFeedSnapshot): Promise<void>;
  getStateSnapshot(): Promise<NewsStateSnapshot | null>;
  saveStateSnapshot(snapshot: NewsStateSnapshot): Promise<void>;
  getAllOfflineArticles(): Promise<OfflineArticleRecord[]>;
  saveOfflineArticles(records: OfflineArticleRecord[]): Promise<void>;
  removeOfflineArticle(articleId: string): Promise<void>;
  clearOfflineArticles(): Promise<void>;
  clearAll(): Promise<void>;
}

const OFFLINE_DB_NAME = 'znews-offline-cache';
const OFFLINE_DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_ARTICLES = 'articles';
const KEY_FEED_SNAPSHOT = 'feed-snapshot';
const KEY_STATE_SNAPSHOT = 'state-snapshot';

export const MAX_OFFLINE_ARTICLES = 80;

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

/**
 * IndexedDB store for PWA & Android WebView offline feed snapshots and readable article bodies.
 */
export class IndexedDbOfflineCache implements OfflineCacheStore {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly dbName: string = OFFLINE_DB_NAME) {}

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB is unavailable'));
    }

    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, OFFLINE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_ARTICLES)) {
          const store = db.createObjectStore(STORE_ARTICLES, { keyPath: 'articleId' });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        db.onclose = () => {
          this.dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error('Failed to open offline IndexedDB'));
      };
    });

    this.dbPromise = promise;
    return promise;
  }

  async getFeedSnapshot(): Promise<CachedFeedSnapshot | null> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_KV, 'readonly');
      const row = await requestToPromise(
        tx.objectStore(STORE_KV).get(KEY_FEED_SNAPSHOT) as IDBRequest<
          { key: string; value: CachedFeedSnapshot } | undefined
        >
      );
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  async saveFeedSnapshot(snapshot: CachedFeedSnapshot): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({ key: KEY_FEED_SNAPSHOT, value: snapshot });
      await transactionDone(tx);
    } catch {
      // Ignore storage quota or private-mode IndexedDB errors.
    }
  }

  async getStateSnapshot(): Promise<NewsStateSnapshot | null> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_KV, 'readonly');
      const row = await requestToPromise(
        tx.objectStore(STORE_KV).get(KEY_STATE_SNAPSHOT) as IDBRequest<
          { key: string; value: NewsStateSnapshot } | undefined
        >
      );
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  async saveStateSnapshot(snapshot: NewsStateSnapshot): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put({ key: KEY_STATE_SNAPSHOT, value: snapshot });
      await transactionDone(tx);
    } catch {
      // Ignore storage quota errors.
    }
  }

  async getAllOfflineArticles(): Promise<OfflineArticleRecord[]> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_ARTICLES, 'readonly');
      const rows = await requestToPromise(
        tx.objectStore(STORE_ARTICLES).getAll() as IDBRequest<OfflineArticleRecord[]>
      );
      return rows.sort((a, b) => b.savedAt - a.savedAt);
    } catch {
      return [];
    }
  }

  async saveOfflineArticles(records: OfflineArticleRecord[]): Promise<void> {
    if (records.length === 0) return;
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      const store = tx.objectStore(STORE_ARTICLES);
      for (const record of records) {
        store.put(record);
      }

      const allReq = store.getAll() as IDBRequest<OfflineArticleRecord[]>;
      allReq.onsuccess = () => {
        const all = allReq.result;
        if (all.length > MAX_OFFLINE_ARTICLES) {
          all.sort((a, b) => b.savedAt - a.savedAt);
          for (const stale of all.slice(MAX_OFFLINE_ARTICLES)) {
            store.delete(stale.articleId);
          }
        }
      };

      await transactionDone(tx);
    } catch {
      // Ignore storage errors cleanly.
    }
  }

  async removeOfflineArticle(articleId: string): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      tx.objectStore(STORE_ARTICLES).delete(articleId);
      await transactionDone(tx);
    } catch {
      // Ignore errors.
    }
  }

  async clearOfflineArticles(): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction(STORE_ARTICLES, 'readwrite');
      tx.objectStore(STORE_ARTICLES).clear();
      await transactionDone(tx);
    } catch {
      // Ignore errors.
    }
  }

  async clearAll(): Promise<void> {
    try {
      const db = await this.openDb();
      const tx = db.transaction([STORE_KV, STORE_ARTICLES], 'readwrite');
      tx.objectStore(STORE_KV).clear();
      tx.objectStore(STORE_ARTICLES).clear();
      await transactionDone(tx);
    } catch {
      // Ignore errors.
    }
  }
}

export class MemoryOfflineCache implements OfflineCacheStore {
  private feedSnapshot: CachedFeedSnapshot | null = null;
  private stateSnapshot: NewsStateSnapshot | null = null;
  private readonly articles = new Map<string, OfflineArticleRecord>();

  async getFeedSnapshot(): Promise<CachedFeedSnapshot | null> {
    return this.feedSnapshot;
  }

  async saveFeedSnapshot(snapshot: CachedFeedSnapshot): Promise<void> {
    this.feedSnapshot = snapshot;
  }

  async getStateSnapshot(): Promise<NewsStateSnapshot | null> {
    return this.stateSnapshot;
  }

  async saveStateSnapshot(snapshot: NewsStateSnapshot): Promise<void> {
    this.stateSnapshot = snapshot;
  }

  async getAllOfflineArticles(): Promise<OfflineArticleRecord[]> {
    return Array.from(this.articles.values()).sort((a, b) => b.savedAt - a.savedAt);
  }

  async saveOfflineArticles(records: OfflineArticleRecord[]): Promise<void> {
    for (const record of records) {
      this.articles.set(record.articleId, record);
    }
    if (this.articles.size > MAX_OFFLINE_ARTICLES) {
      const sorted = Array.from(this.articles.values()).sort((a, b) => b.savedAt - a.savedAt);
      for (const stale of sorted.slice(MAX_OFFLINE_ARTICLES)) {
        this.articles.delete(stale.articleId);
      }
    }
  }

  async removeOfflineArticle(articleId: string): Promise<void> {
    this.articles.delete(articleId);
  }

  async clearOfflineArticles(): Promise<void> {
    this.articles.clear();
  }

  async clearAll(): Promise<void> {
    this.feedSnapshot = null;
    this.stateSnapshot = null;
    this.articles.clear();
  }
}

export function createDefaultOfflineCache(userId?: string): OfflineCacheStore {
  if (typeof indexedDB !== 'undefined') {
    const dbName = userId?.trim() ? `${OFFLINE_DB_NAME}-${userId.trim()}` : OFFLINE_DB_NAME;
    return new IndexedDbOfflineCache(dbName);
  }
  return new MemoryOfflineCache();
}
