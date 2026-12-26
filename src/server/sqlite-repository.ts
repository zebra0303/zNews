import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { MS_PER_DAY } from '@/domain/scoring/time-decay';
import type {
  Article,
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '@/domain/types';
import {
  migrateEventForDelete,
  migrateEventForRename,
  migrateExclusionRuleForRename,
  normalizeExclusionRule,
  normalizeKeywordRule,
  resolveRenamedKeywordRule,
  sanitizeSettings,
} from '@/repositories/helpers';
import {
  DEFAULT_USER_SETTINGS,
  type NewsRepository,
  type NewsStateSnapshot,
} from '@/repositories/types';

export const HOT_WINDOW_DAYS = 90;
export const RETENTION_DAYS = 730;
export const MAX_READ_ARTICLES = 5_000;
export const MAX_DISMISSED_ARTICLES = 2_000;
export const MAX_ARTICLE_KEYWORDS_CACHE = 5_000;
export const MAX_ARTICLE_META_CACHE = 10_000;
export const MAX_ARTICLE_READER_CACHE = 2_000;
export const ARTICLE_META_MAX_AGE_DAYS = 30;
export const ARTICLE_READER_MAX_AGE_DAYS = 14;
export const MAINTENANCE_WRITE_INTERVAL = 100;
export const MAINTENANCE_TIME_INTERVAL_MS = 12 * 60 * 60 * 1000;
const SQLITE_BATCH_CHUNK_SIZE = 200;

export interface CachedArticleMeta {
  imageUrl?: string;
  summary?: string;
  status: 'ok' | 'empty';
  updatedAt: number;
}

export interface CachedArticleReader {
  paragraphs: string[];
  imageUrl?: string;
  byline?: string;
  status: 'ok' | 'empty';
  updatedAt: number;
}

export interface MaintenanceReport {
  prunedAncientEvents: number;
  compactedSourceEvents: number;
  compactedBucketsWritten: number;
}

interface EventRow {
  id: string;
  article_id: string;
  keywords_json: string;
  weight: number;
  type: string;
  timestamp: number;
  compacted: number;
}

interface BookmarkRow {
  article_id: string;
  article_json: string;
  bookmarked_at: number;
}

interface KeywordRuleRow {
  keyword: string;
  display_label: string;
  status: string;
  updated_at: number;
}

interface ExclusionRuleRow {
  id: string;
  target_keyword: string | null;
  target_display_label: string | null;
  exclude_phrase: string;
  created_at: number;
}

function parseKeywordsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rowToEvent(row: EventRow): InteractionEvent {
  return {
    id: row.id,
    articleId: row.article_id,
    keywords: parseKeywordsJson(row.keywords_json),
    weight: row.weight,
    type: row.type as InteractionType,
    timestamp: row.timestamp,
  };
}

function utcDayKey(timestampMs: number): { dayKey: string; noonMs: number } {
  const date = new Date(timestampMs);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const dayKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const noonMs = Date.UTC(year, month, day, 12, 0, 0);
  return { dayKey, noonMs };
}

export class SqliteNewsRepository implements NewsRepository {
  private readonly db: DatabaseSync;
  private writesSinceMaintenance = 0;
  private lastMaintenanceAt = 0;

  constructor(dbFilePath: string) {
    if (dbFilePath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
    }
    this.db = new DatabaseSync(dbFilePath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA auto_vacuum = INCREMENTAL;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -8000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS interaction_events (
        id TEXT PRIMARY KEY,
        article_id TEXT NOT NULL,
        keywords_json TEXT NOT NULL,
        weight REAL NOT NULL,
        type TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        compacted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_events_timestamp ON interaction_events(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_events_article_type ON interaction_events(article_id, type);
      CREATE INDEX IF NOT EXISTS idx_events_compacted_ts ON interaction_events(compacted, timestamp);

      CREATE TABLE IF NOT EXISTS read_articles (
        article_id TEXT PRIMARY KEY,
        read_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_read_articles_at ON read_articles(read_at DESC);

      CREATE TABLE IF NOT EXISTS bookmarks (
        article_id TEXT PRIMARY KEY,
        article_json TEXT NOT NULL,
        bookmarked_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bookmarks_at ON bookmarks(bookmarked_at DESC);

      CREATE TABLE IF NOT EXISTS keyword_rules (
        keyword TEXT PRIMARY KEY,
        display_label TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS exclusion_rules (
        id TEXT PRIMARY KEY,
        target_keyword TEXT,
        target_display_label TEXT,
        exclude_phrase TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_exclusion_rules_created ON exclusion_rules(created_at DESC);

      CREATE TABLE IF NOT EXISTS dismissed_articles (
        article_id TEXT PRIMARY KEY,
        dismissed_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dismissed_at ON dismissed_articles(dismissed_at DESC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS article_keywords (
        article_id TEXT PRIMARY KEY,
        keywords_json TEXT NOT NULL,
        source TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_article_keywords_updated ON article_keywords(updated_at DESC);

      CREATE TABLE IF NOT EXISTS article_meta (
        article_id TEXT PRIMARY KEY,
        image_url TEXT,
        summary TEXT,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_article_meta_updated ON article_meta(updated_at DESC);

      CREATE TABLE IF NOT EXISTS article_reader_cache (
        article_id TEXT PRIMARY KEY,
        paragraphs_json TEXT NOT NULL,
        image_url TEXT,
        byline TEXT,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_article_reader_updated ON article_reader_cache(updated_at DESC);
    `);
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction is already closed.
      }
      throw err;
    }
  }

  private maybeScheduleMaintenance(): void {
    this.writesSinceMaintenance += 1;
    const nowMs = Date.now();
    const timeDue =
      this.lastMaintenanceAt > 0 && nowMs - this.lastMaintenanceAt >= MAINTENANCE_TIME_INTERVAL_MS;
    if (this.writesSinceMaintenance >= MAINTENANCE_WRITE_INTERVAL || timeDue) {
      this.writesSinceMaintenance = 0;
      this.runMaintenance(nowMs);
    }
  }

  /**
   * 10-year performance maintenance:
   * - Prunes events older than RETENTION_DAYS (730d, decayed to ~0 even at H=35).
   * - Compacts uncompacted events aged HOT_WINDOW_DAYS..RETENTION_DAYS (90..730d)
   *   into 1 daily bucket per (UTC day, keyword, weight sign), preserving exact
   *   half-life decay math while bounding table size to O(1) over a decade.
   * - Bounds read_articles and dismissed_articles to fixed maximum row counts.
   */
  runMaintenance(
    nowMs: number = Date.now(),
    limits: {
      hotWindowDays?: number;
      retentionDays?: number;
      maxReadArticles?: number;
      maxDismissedArticles?: number;
    } = {}
  ): MaintenanceReport {
    const hotCutoff = nowMs - (limits.hotWindowDays ?? HOT_WINDOW_DAYS) * MS_PER_DAY;
    const retentionCutoff = nowMs - (limits.retentionDays ?? RETENTION_DAYS) * MS_PER_DAY;
    const maxReads = limits.maxReadArticles ?? MAX_READ_ARTICLES;
    const maxDismissed = limits.maxDismissedArticles ?? MAX_DISMISSED_ARTICLES;

    const report = this.runInTransaction<MaintenanceReport>(() => {
      const pruneRes = this.db
        .prepare('DELETE FROM interaction_events WHERE timestamp < ?')
        .run(retentionCutoff);
      const prunedAncientEvents = Number(pruneRes.changes ?? 0);

      const candidates = this.db
        .prepare(
          `SELECT id, article_id, keywords_json, weight, type, timestamp, compacted
           FROM interaction_events
           WHERE compacted = 0 AND timestamp < ? AND timestamp >= ?`
        )
        .all(hotCutoff, retentionCutoff) as unknown as EventRow[];

      const buckets = new Map<
        string,
        {
          id: string;
          dayKey: string;
          noonMs: number;
          displayLabel: string;
          weight: number;
          sign: 'pos' | 'neg';
          latestTs: number;
        }
      >();

      const deleteStmt = this.db.prepare('DELETE FROM interaction_events WHERE id = ?');

      for (const row of candidates) {
        const keywords = parseKeywordsJson(row.keywords_json);
        const { dayKey, noonMs } = utcDayKey(row.timestamp);
        const sign: 'pos' | 'neg' = row.weight >= 0 ? 'pos' : 'neg';
        const seen = new Set<string>();

        for (const rawKw of keywords) {
          const norm = normalizeKeyword(rawKw);
          if (!norm || seen.has(norm)) continue;
          seen.add(norm);

          const bucketId = `cmp_${dayKey}_${sign}_${norm}`;
          const existing = buckets.get(bucketId);
          if (existing) {
            existing.weight += row.weight;
            if (row.timestamp >= existing.latestTs) {
              existing.latestTs = row.timestamp;
              existing.displayLabel = rawKw.trim();
            }
          } else {
            buckets.set(bucketId, {
              id: bucketId,
              dayKey,
              noonMs,
              displayLabel: rawKw.trim(),
              weight: row.weight,
              sign,
              latestTs: row.timestamp,
            });
          }
        }

        deleteStmt.run(row.id);
      }

      const selectExistingBucket = this.db.prepare(
        'SELECT weight, keywords_json FROM interaction_events WHERE id = ?'
      );
      const upsertBucket = this.db.prepare(
        `INSERT INTO interaction_events (id, article_id, keywords_json, weight, type, timestamp, compacted)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           weight = excluded.weight,
           keywords_json = excluded.keywords_json`
      );

      for (const bucket of buckets.values()) {
        const existing = selectExistingBucket.get(bucket.id) as
          { weight: number; keywords_json: string } | undefined;
        const totalWeight = (existing?.weight ?? 0) + bucket.weight;
        upsertBucket.run(
          bucket.id,
          `compacted:${bucket.dayKey}`,
          JSON.stringify([bucket.displayLabel]),
          totalWeight,
          bucket.sign === 'pos' ? 'click' : 'dislike',
          bucket.noonMs
        );
      }

      // Cap read_articles and dismissed_articles tables
      this.db
        .prepare(
          `DELETE FROM read_articles
           WHERE article_id NOT IN (
             SELECT article_id FROM read_articles ORDER BY read_at DESC LIMIT ?
           )`
        )
        .run(maxReads);

      this.db
        .prepare(
          `DELETE FROM dismissed_articles
           WHERE article_id NOT IN (
             SELECT article_id FROM dismissed_articles ORDER BY dismissed_at DESC LIMIT ?
           )`
        )
        .run(maxDismissed);

      this.db
        .prepare(
          `DELETE FROM article_keywords
           WHERE article_id NOT IN (
             SELECT article_id FROM article_keywords ORDER BY updated_at DESC LIMIT ?
           )`
        )
        .run(MAX_ARTICLE_KEYWORDS_CACHE);

      const metaExpiryCutoff = nowMs - ARTICLE_META_MAX_AGE_DAYS * MS_PER_DAY;
      this.db.prepare('DELETE FROM article_meta WHERE updated_at < ?').run(metaExpiryCutoff);
      this.db
        .prepare(
          `DELETE FROM article_meta
           WHERE article_id NOT IN (
             SELECT article_id FROM article_meta ORDER BY updated_at DESC LIMIT ?
           )`
        )
        .run(MAX_ARTICLE_META_CACHE);

      const readerExpiryCutoff = nowMs - ARTICLE_READER_MAX_AGE_DAYS * MS_PER_DAY;
      this.db
        .prepare('DELETE FROM article_reader_cache WHERE updated_at < ?')
        .run(readerExpiryCutoff);
      this.db
        .prepare(
          `DELETE FROM article_reader_cache
           WHERE article_id NOT IN (
             SELECT article_id FROM article_reader_cache ORDER BY updated_at DESC LIMIT ?
           )`
        )
        .run(MAX_ARTICLE_READER_CACHE);

      return {
        prunedAncientEvents,
        compactedSourceEvents: candidates.length,
        compactedBucketsWritten: buckets.size,
      };
    });

    this.lastMaintenanceAt = nowMs;
    this.db.exec('PRAGMA incremental_vacuum(200)');
    this.db.exec('PRAGMA wal_checkpoint(PASSIVE)');
    this.db.exec('PRAGMA optimize');
    return report;
  }

  close(): void {
    this.db.close();
  }

  async getEvents(): Promise<InteractionEvent[]> {
    const rows = this.db
      .prepare(
        'SELECT id, article_id, keywords_json, weight, type, timestamp, compacted FROM interaction_events ORDER BY timestamp ASC'
      )
      .all() as unknown as EventRow[];
    return rows.map(rowToEvent);
  }

  async addEvent(event: InteractionEvent): Promise<boolean> {
    const inserted = this.runInTransaction(() => {
      if (event.type === 'click' && !event.articleId.startsWith('compacted:')) {
        const alreadyRead =
          this.db
            .prepare('SELECT 1 FROM read_articles WHERE article_id = ? LIMIT 1')
            .get(event.articleId) !== undefined ||
          this.db
            .prepare(
              `SELECT 1 FROM interaction_events
               WHERE article_id = ? AND type = 'click' LIMIT 1`
            )
            .get(event.articleId) !== undefined;
        if (alreadyRead) {
          return false;
        }
      } else if (event.type === 'like' || event.type === 'bookmark') {
        const alreadyRecorded =
          this.db
            .prepare(
              `SELECT 1 FROM interaction_events
               WHERE article_id = ? AND type = ? LIMIT 1`
            )
            .get(event.articleId, event.type) !== undefined;
        if (alreadyRecorded) {
          return false;
        }
      }

      this.db
        .prepare(
          `INSERT INTO interaction_events (id, article_id, keywords_json, weight, type, timestamp, compacted)
           VALUES (?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(id) DO UPDATE SET
             article_id = excluded.article_id,
             keywords_json = excluded.keywords_json,
             weight = excluded.weight,
             type = excluded.type,
             timestamp = excluded.timestamp`
        )
        .run(
          event.id,
          event.articleId,
          JSON.stringify(event.keywords),
          event.weight,
          event.type,
          event.timestamp
        );

      if (event.type === 'click' && !event.articleId.startsWith('compacted:')) {
        this.db
          .prepare(
            `INSERT INTO read_articles (article_id, read_at)
             VALUES (?, ?)
             ON CONFLICT(article_id) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)`
          )
          .run(event.articleId, event.timestamp);
      }

      return true;
    });
    if (inserted) {
      this.maybeScheduleMaintenance();
    }
    return inserted;
  }

  async removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void> {
    this.db
      .prepare('DELETE FROM interaction_events WHERE article_id = ? AND type = ?')
      .run(articleId, type);
  }

  async updateEventKeywords(eventId: string, keywords: string[]): Promise<void> {
    const cleaned = keywords.map((k) => k.trim()).filter((k) => k.length > 0);
    if (cleaned.length === 0) return;
    this.db
      .prepare('UPDATE interaction_events SET keywords_json = ? WHERE id = ?')
      .run(JSON.stringify(cleaned), eventId);
  }

  getCachedArticleKeywords(articleId: string): string[] | null {
    const row = this.db
      .prepare('SELECT keywords_json FROM article_keywords WHERE article_id = ?')
      .get(articleId) as { keywords_json: string } | undefined;
    if (!row) return null;
    const parsed = parseKeywordsJson(row.keywords_json);
    return parsed.length > 0 ? parsed : null;
  }

  getCachedArticleKeywordsBatch(articleIds: string[]): Map<string, string[]> {
    const result = new Map<string, string[]>();
    const uniqueIds = Array.from(new Set(articleIds.filter((id) => id.trim().length > 0)));
    if (uniqueIds.length === 0) return result;

    for (let offset = 0; offset < uniqueIds.length; offset += SQLITE_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + SQLITE_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = this.db
        .prepare(
          `SELECT article_id, keywords_json FROM article_keywords WHERE article_id IN (${placeholders})`
        )
        .all(...chunk) as unknown as Array<{ article_id: string; keywords_json: string }>;

      for (const row of rows) {
        const parsed = parseKeywordsJson(row.keywords_json);
        if (parsed.length > 0) {
          result.set(row.article_id, parsed);
        }
      }
    }
    return result;
  }

  setCachedArticleKeywords(articleId: string, keywords: string[], source: string): void {
    const cleaned = keywords.map((k) => k.trim()).filter((k) => k.length > 0);
    if (!articleId.trim() || cleaned.length === 0) return;
    this.db
      .prepare(
        `INSERT INTO article_keywords (article_id, keywords_json, source, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(article_id) DO UPDATE SET
           keywords_json = excluded.keywords_json,
           source = excluded.source,
           updated_at = excluded.updated_at`
      )
      .run(articleId, JSON.stringify(cleaned), source, Date.now());
    this.maybeScheduleMaintenance();
  }

  getCachedArticleMeta(articleId: string): CachedArticleMeta | null {
    const row = this.db
      .prepare(
        'SELECT image_url, summary, status, updated_at FROM article_meta WHERE article_id = ?'
      )
      .get(articleId) as
      | { image_url: string | null; summary: string | null; status: string; updated_at: number }
      | undefined;
    if (!row) return null;
    return {
      ...(row.image_url ? { imageUrl: row.image_url } : {}),
      ...(row.summary ? { summary: row.summary } : {}),
      status: row.status === 'ok' ? 'ok' : 'empty',
      updatedAt: row.updated_at,
    };
  }

  getCachedArticleMetaBatch(articleIds: string[]): Map<string, CachedArticleMeta> {
    const result = new Map<string, CachedArticleMeta>();
    const uniqueIds = Array.from(new Set(articleIds.filter((id) => id.trim().length > 0)));
    if (uniqueIds.length === 0) return result;

    for (let offset = 0; offset < uniqueIds.length; offset += SQLITE_BATCH_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + SQLITE_BATCH_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = this.db
        .prepare(
          `SELECT article_id, image_url, summary, status, updated_at
           FROM article_meta
           WHERE article_id IN (${placeholders})`
        )
        .all(...chunk) as unknown as Array<{
        article_id: string;
        image_url: string | null;
        summary: string | null;
        status: string;
        updated_at: number;
      }>;

      for (const row of rows) {
        result.set(row.article_id, {
          ...(row.image_url ? { imageUrl: row.image_url } : {}),
          ...(row.summary ? { summary: row.summary } : {}),
          status: row.status === 'ok' ? 'ok' : 'empty',
          updatedAt: row.updated_at,
        });
      }
    }
    return result;
  }

  setCachedArticleMeta(
    articleId: string,
    meta: { imageUrl?: string; summary?: string; status: 'ok' | 'empty' },
    updatedAt: number = Date.now()
  ): void {
    const trimmedId = articleId.trim();
    if (!trimmedId) return;
    const imageUrl = meta.imageUrl?.trim() || null;
    const summary = meta.summary?.trim() || null;
    this.db
      .prepare(
        `INSERT INTO article_meta (article_id, image_url, summary, status, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(article_id) DO UPDATE SET
           image_url = COALESCE(excluded.image_url, article_meta.image_url),
           summary = COALESCE(excluded.summary, article_meta.summary),
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run(trimmedId, imageUrl, summary, meta.status, updatedAt);
    this.maybeScheduleMaintenance();
  }

  getCachedArticleReader(articleId: string): CachedArticleReader | null {
    const trimmedId = articleId.trim();
    if (!trimmedId) return null;
    const row = this.db
      .prepare(
        `SELECT paragraphs_json, image_url, byline, status, updated_at
         FROM article_reader_cache
         WHERE article_id = ?`
      )
      .get(trimmedId) as
      | {
          paragraphs_json: string;
          image_url: string | null;
          byline: string | null;
          status: string;
          updated_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      paragraphs: parseKeywordsJson(row.paragraphs_json),
      ...(row.image_url ? { imageUrl: row.image_url } : {}),
      ...(row.byline ? { byline: row.byline } : {}),
      status: row.status === 'ok' ? 'ok' : 'empty',
      updatedAt: row.updated_at,
    };
  }

  setCachedArticleReader(
    articleId: string,
    reader: { paragraphs: string[]; imageUrl?: string; byline?: string; status: 'ok' | 'empty' },
    updatedAt: number = Date.now()
  ): void {
    const trimmedId = articleId.trim();
    if (!trimmedId) return;
    const paragraphsJson = JSON.stringify(reader.paragraphs);
    const imageUrl = reader.imageUrl?.trim() || null;
    const byline = reader.byline?.trim() || null;
    this.db
      .prepare(
        `INSERT INTO article_reader_cache (article_id, paragraphs_json, image_url, byline, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(article_id) DO UPDATE SET
           paragraphs_json = excluded.paragraphs_json,
           image_url = COALESCE(excluded.image_url, article_reader_cache.image_url),
           byline = COALESCE(excluded.byline, article_reader_cache.byline),
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run(trimmedId, paragraphsJson, imageUrl, byline, reader.status, updatedAt);
    this.maybeScheduleMaintenance();
  }

  async clearEvents(): Promise<void> {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM interaction_events');
      this.db.exec('DELETE FROM read_articles');
    });
  }

  async renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void> {
    const oldNorm = normalizeKeyword(oldKeyword);
    const trimmedNew = newDisplayLabel.trim();
    const newNorm = normalizeKeyword(trimmedNew);
    if (!oldNorm || !newNorm) return;

    this.runInTransaction(() => {
      const eventRows = this.db
        .prepare(
          'SELECT id, article_id, keywords_json, weight, type, timestamp, compacted FROM interaction_events'
        )
        .all() as unknown as EventRow[];

      const updateEvent = this.db.prepare(
        'UPDATE interaction_events SET article_id = ?, keywords_json = ? WHERE id = ?'
      );
      for (const row of eventRows) {
        const event = rowToEvent(row);
        const migrated = migrateEventForRename(event, oldNorm, newNorm, trimmedNew);
        if (migrated) {
          updateEvent.run(migrated.articleId, JSON.stringify(migrated.keywords), migrated.id);
        }
      }

      const oldRuleRow = this.db
        .prepare(
          'SELECT keyword, display_label, status, updated_at FROM keyword_rules WHERE keyword = ?'
        )
        .get(oldNorm) as KeywordRuleRow | undefined;
      if (oldRuleRow) {
        const existingNewRow =
          oldNorm === newNorm
            ? oldRuleRow
            : (this.db
                .prepare(
                  'SELECT keyword, display_label, status, updated_at FROM keyword_rules WHERE keyword = ?'
                )
                .get(newNorm) as KeywordRuleRow | undefined);

        const toRule = (r: KeywordRuleRow): KeywordRule => ({
          keyword: r.keyword,
          displayLabel: r.display_label,
          status: r.status as KeywordRule['status'],
          updatedAt: r.updated_at,
        });

        const resolved = resolveRenamedKeywordRule(
          toRule(oldRuleRow),
          existingNewRow ? toRule(existingNewRow) : undefined,
          oldNorm,
          newNorm,
          trimmedNew
        );

        if (oldNorm !== newNorm) {
          this.db.prepare('DELETE FROM keyword_rules WHERE keyword = ?').run(oldNorm);
        }
        if (resolved) {
          this.db
            .prepare(
              `INSERT INTO keyword_rules (keyword, display_label, status, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(keyword) DO UPDATE SET
                 display_label = excluded.display_label,
                 status = excluded.status,
                 updated_at = excluded.updated_at`
            )
            .run(resolved.keyword, resolved.displayLabel, resolved.status, resolved.updatedAt);
        }
      }

      const exRows = this.db
        .prepare(
          'SELECT id, target_keyword, target_display_label, exclude_phrase, created_at FROM exclusion_rules WHERE target_keyword = ?'
        )
        .all(oldNorm) as unknown as ExclusionRuleRow[];

      const updateEx = this.db.prepare(
        'UPDATE exclusion_rules SET target_keyword = ?, target_display_label = ? WHERE id = ?'
      );
      for (const row of exRows) {
        const rule: ExclusionRule = {
          id: row.id,
          targetKeyword: row.target_keyword ?? undefined,
          targetDisplayLabel: row.target_display_label ?? undefined,
          excludePhrase: row.exclude_phrase,
          createdAt: row.created_at,
        };
        const migrated = migrateExclusionRuleForRename(rule, oldNorm, newNorm, trimmedNew);
        if (migrated) {
          updateEx.run(
            migrated.targetKeyword ?? null,
            migrated.targetDisplayLabel ?? null,
            migrated.id
          );
        }
      }
    });
  }

  async deleteKeyword(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) return;

    this.runInTransaction(() => {
      const eventRows = this.db
        .prepare(
          'SELECT id, article_id, keywords_json, weight, type, timestamp, compacted FROM interaction_events'
        )
        .all() as unknown as EventRow[];

      const deleteEvent = this.db.prepare('DELETE FROM interaction_events WHERE id = ?');
      const updateEvent = this.db.prepare(
        'UPDATE interaction_events SET keywords_json = ? WHERE id = ?'
      );

      for (const row of eventRows) {
        const event = rowToEvent(row);
        const migrated = migrateEventForDelete(event, norm);
        if (migrated.action === 'delete') {
          deleteEvent.run(event.id);
        } else if (migrated.action === 'update') {
          updateEvent.run(JSON.stringify(migrated.event.keywords), migrated.event.id);
        }
      }

      this.db.prepare('DELETE FROM keyword_rules WHERE keyword = ?').run(norm);
    });
  }

  async getBookmarks(): Promise<BookmarkedArticle[]> {
    const rows = this.db
      .prepare(
        'SELECT article_id, article_json, bookmarked_at FROM bookmarks ORDER BY bookmarked_at DESC'
      )
      .all() as unknown as BookmarkRow[];

    const result: BookmarkedArticle[] = [];
    for (const row of rows) {
      try {
        const article = JSON.parse(row.article_json) as Article;
        result.push({
          articleId: row.article_id,
          article,
          bookmarkedAt: row.bookmarked_at,
        });
      } catch {
        // Skip corrupt row gracefully.
      }
    }
    return result;
  }

  async saveBookmark(bookmark: BookmarkedArticle): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO bookmarks (article_id, article_json, bookmarked_at)
         VALUES (?, ?, ?)
         ON CONFLICT(article_id) DO UPDATE SET
           article_json = excluded.article_json,
           bookmarked_at = excluded.bookmarked_at`
      )
      .run(bookmark.articleId, JSON.stringify(bookmark.article), bookmark.bookmarkedAt);
  }

  async removeBookmark(articleId: string): Promise<void> {
    this.db.prepare('DELETE FROM bookmarks WHERE article_id = ?').run(articleId);
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    const rows = this.db
      .prepare('SELECT keyword, display_label, status, updated_at FROM keyword_rules')
      .all() as unknown as KeywordRuleRow[];
    return rows.map((r) => ({
      keyword: r.keyword,
      displayLabel: r.display_label,
      status: r.status as KeywordRule['status'],
      updatedAt: r.updated_at,
    }));
  }

  async upsertKeywordRule(rule: KeywordRule): Promise<void> {
    const normalized = normalizeKeywordRule(rule);
    if (!normalized) return;
    this.db
      .prepare(
        `INSERT INTO keyword_rules (keyword, display_label, status, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(keyword) DO UPDATE SET
           display_label = excluded.display_label,
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run(normalized.keyword, normalized.displayLabel, normalized.status, normalized.updatedAt);
  }

  async deleteKeywordRule(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) return;
    this.db.prepare('DELETE FROM keyword_rules WHERE keyword = ?').run(norm);
  }

  async getExclusionRules(): Promise<ExclusionRule[]> {
    const rows = this.db
      .prepare(
        'SELECT id, target_keyword, target_display_label, exclude_phrase, created_at FROM exclusion_rules ORDER BY created_at DESC'
      )
      .all() as unknown as ExclusionRuleRow[];
    return rows.map((r) => ({
      id: r.id,
      ...(r.target_keyword ? { targetKeyword: r.target_keyword } : {}),
      ...(r.target_display_label ? { targetDisplayLabel: r.target_display_label } : {}),
      excludePhrase: r.exclude_phrase,
      createdAt: r.created_at,
    }));
  }

  async addExclusionRule(rule: ExclusionRule): Promise<void> {
    const normalized = normalizeExclusionRule(rule);
    if (!normalized) return;
    this.db
      .prepare(
        `INSERT INTO exclusion_rules (id, target_keyword, target_display_label, exclude_phrase, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           target_keyword = excluded.target_keyword,
           target_display_label = excluded.target_display_label,
           exclude_phrase = excluded.exclude_phrase,
           created_at = excluded.created_at`
      )
      .run(
        normalized.id,
        normalized.targetKeyword ?? null,
        normalized.targetDisplayLabel ?? null,
        normalized.excludePhrase,
        normalized.createdAt
      );
  }

  async deleteExclusionRule(id: string): Promise<void> {
    this.db.prepare('DELETE FROM exclusion_rules WHERE id = ?').run(id);
  }

  async getDismissedArticleIds(): Promise<string[]> {
    const rows = this.db
      .prepare('SELECT article_id FROM dismissed_articles ORDER BY dismissed_at DESC')
      .all() as unknown as Array<{ article_id: string }>;
    return rows.map((r) => r.article_id);
  }

  async addDismissedArticleId(articleId: string): Promise<void> {
    const trimmed = articleId.trim();
    if (!trimmed) return;
    this.db
      .prepare(
        `INSERT INTO dismissed_articles (article_id, dismissed_at)
         VALUES (?, ?)
         ON CONFLICT(article_id) DO UPDATE SET dismissed_at = excluded.dismissed_at`
      )
      .run(trimmed, Date.now());
    this.maybeScheduleMaintenance();
  }

  async clearDismissedArticleIds(): Promise<void> {
    this.db.exec('DELETE FROM dismissed_articles');
  }

  async getSettings(): Promise<UserSettings> {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('user-settings') as { value_json: string } | undefined;
    if (!row) return { ...DEFAULT_USER_SETTINGS };
    try {
      return sanitizeSettings(JSON.parse(row.value_json) as Partial<UserSettings>);
    } catch {
      return { ...DEFAULT_USER_SETTINGS };
    }
  }

  async saveSettings(settings: UserSettings): Promise<void> {
    const clean = sanitizeSettings(settings);
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json)
         VALUES ('user-settings', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run(JSON.stringify(clean));
  }

  async getReadArticleIds(): Promise<string[]> {
    const rows = this.db
      .prepare('SELECT article_id FROM read_articles ORDER BY read_at DESC LIMIT ?')
      .all(MAX_READ_ARTICLES) as unknown as Array<{ article_id: string }>;
    return rows.map((r) => r.article_id);
  }

  async getStateSnapshot(): Promise<NewsStateSnapshot> {
    const [
      events,
      readArticleIds,
      bookmarks,
      rules,
      exclusionRules,
      dismissedArticleIds,
      settings,
    ] = await Promise.all([
      this.getEvents(),
      this.getReadArticleIds(),
      this.getBookmarks(),
      this.getKeywordRules(),
      this.getExclusionRules(),
      this.getDismissedArticleIds(),
      this.getSettings(),
    ]);

    return {
      events,
      readArticleIds,
      bookmarks,
      rules,
      exclusionRules,
      dismissedArticleIds,
      settings,
    };
  }

  async importSnapshot(snapshot: NewsStateSnapshot): Promise<void> {
    this.runInTransaction(() => {
      const insertEvent = this.db.prepare(
        `INSERT OR IGNORE INTO interaction_events (id, article_id, keywords_json, weight, type, timestamp, compacted)
         VALUES (?, ?, ?, ?, ?, ?, 0)`
      );
      const insertRead = this.db.prepare(
        `INSERT OR IGNORE INTO read_articles (article_id, read_at) VALUES (?, ?)`
      );
      for (const ev of snapshot.events) {
        insertEvent.run(
          ev.id,
          ev.articleId,
          JSON.stringify(ev.keywords),
          ev.weight,
          ev.type,
          ev.timestamp
        );
        if (ev.type === 'click') {
          insertRead.run(ev.articleId, ev.timestamp);
        }
      }
      for (const id of snapshot.readArticleIds) {
        insertRead.run(id, Date.now());
      }

      const insertBookmark = this.db.prepare(
        `INSERT OR IGNORE INTO bookmarks (article_id, article_json, bookmarked_at)
         VALUES (?, ?, ?)`
      );
      for (const bm of snapshot.bookmarks) {
        insertBookmark.run(bm.articleId, JSON.stringify(bm.article), bm.bookmarkedAt);
      }

      const insertRule = this.db.prepare(
        `INSERT OR IGNORE INTO keyword_rules (keyword, display_label, status, updated_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const rule of snapshot.rules) {
        const norm = normalizeKeywordRule(rule);
        if (norm) {
          insertRule.run(norm.keyword, norm.displayLabel, norm.status, norm.updatedAt);
        }
      }

      const insertEx = this.db.prepare(
        `INSERT OR IGNORE INTO exclusion_rules (id, target_keyword, target_display_label, exclude_phrase, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const rule of snapshot.exclusionRules) {
        const norm = normalizeExclusionRule(rule);
        if (norm) {
          insertEx.run(
            norm.id,
            norm.targetKeyword ?? null,
            norm.targetDisplayLabel ?? null,
            norm.excludePhrase,
            norm.createdAt
          );
        }
      }

      const insertDismissed = this.db.prepare(
        `INSERT OR IGNORE INTO dismissed_articles (article_id, dismissed_at) VALUES (?, ?)`
      );
      const now = Date.now();
      for (const id of snapshot.dismissedArticleIds) {
        if (id.trim()) insertDismissed.run(id.trim(), now);
      }

      const cleanSettings = sanitizeSettings(snapshot.settings);
      this.db
        .prepare(
          `INSERT INTO settings (key, value_json)
           VALUES ('user-settings', ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
        )
        .run(JSON.stringify(cleanSettings));
    });

    this.runMaintenance(Date.now());
  }
}

const globalForSqlite = globalThis as unknown as {
  __znewsSqliteRepo?: SqliteNewsRepository;
};

export function getServerRepository(): SqliteNewsRepository {
  if (!globalForSqlite.__znewsSqliteRepo) {
    const dbPath =
      process.env.ZNEWS_DB_PATH?.trim() || path.join(process.cwd(), 'data', 'znews.db');
    globalForSqlite.__znewsSqliteRepo = new SqliteNewsRepository(dbPath);
  }
  return globalForSqlite.__znewsSqliteRepo;
}
