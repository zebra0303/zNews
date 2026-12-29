import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateId } from '@zebra/core';
import {
  type AuthUser,
  deriveUsernameBaseFromEmail,
  normalizeEmail,
  normalizeUsername,
  type UserRole,
} from '@/domain/auth';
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
import { hashPasswordSync } from '@/server/password';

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

export const SCHEMA_VERSION = 2;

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
  prunedExpiredSessions: number;
  compactedSourceEvents: number;
  compactedBucketsWritten: number;
}

export interface UserRecord {
  id: string;
  username: string;
  email: string;
  passwordHash: string | null;
  role: UserRole;
  mustChangePassword: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface OAuthAccountRecord {
  id: string;
  provider: 'google';
  providerAccountId: string;
  userId: string;
  email: string;
  createdAt: number;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
}

interface UserRow {
  id: string;
  username: string;
  email: string;
  password_hash: string | null;
  role: string;
  must_change_password: number;
  created_at: number;
  updated_at: number;
}

interface OAuthAccountRow {
  id: string;
  provider: string;
  provider_account_id: string;
  user_id: string;
  email: string;
  created_at: number;
}

interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: number;
  last_active_at: number;
  expires_at: number;
}

interface EventRow {
  user_id: string;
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

function rowToUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: row.must_change_password === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToOAuthAccount(row: OAuthAccountRow): OAuthAccountRecord {
  return {
    id: row.id,
    provider: 'google',
    providerAccountId: row.provider_account_id,
    userId: row.user_id,
    email: row.email,
    createdAt: row.created_at,
  };
}

function rowToSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    expiresAt: row.expires_at,
  };
}

function rowToEvent(
  row: Pick<EventRow, 'id' | 'article_id' | 'keywords_json' | 'weight' | 'type' | 'timestamp'>
): InteractionEvent {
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

function compactBackupTimestamp(now: Date = new Date()): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

const AUTH_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS oauth_accounts (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(provider, provider_account_id)
  );
  CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_active_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS auth_transfer_codes (
    code_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nonce_challenge TEXT NOT NULL,
    return_to TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_transfer_codes_expires ON auth_transfer_codes(expires_at);
  CREATE INDEX IF NOT EXISTS idx_auth_transfer_codes_nonce ON auth_transfer_codes(nonce_challenge);
`;

const SHARED_CACHE_TABLES_DDL = `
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
`;

const USER_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS interaction_events (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    article_id TEXT NOT NULL,
    keywords_json TEXT NOT NULL,
    weight REAL NOT NULL,
    type TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    compacted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, id)
  );

  CREATE TABLE IF NOT EXISTS read_articles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    article_id TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, article_id)
  );

  CREATE TABLE IF NOT EXISTS bookmarks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    article_id TEXT NOT NULL,
    article_json TEXT NOT NULL,
    bookmarked_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, article_id)
  );

  CREATE TABLE IF NOT EXISTS keyword_rules (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    keyword TEXT NOT NULL,
    display_label TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, keyword)
  );

  CREATE TABLE IF NOT EXISTS exclusion_rules (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    target_keyword TEXT,
    target_display_label TEXT,
    exclude_phrase TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  CREATE TABLE IF NOT EXISTS dismissed_articles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    article_id TEXT NOT NULL,
    dismissed_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, article_id)
  );

  CREATE TABLE IF NOT EXISTS settings (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
`;

const USER_INDEXES_DDL = `
  CREATE INDEX IF NOT EXISTS idx_events_user_timestamp ON interaction_events(user_id, timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_events_user_article_type ON interaction_events(user_id, article_id, type);
  CREATE INDEX IF NOT EXISTS idx_events_user_compacted_ts ON interaction_events(user_id, compacted, timestamp);
  CREATE INDEX IF NOT EXISTS idx_read_articles_user_at ON read_articles(user_id, read_at DESC);
  CREATE INDEX IF NOT EXISTS idx_bookmarks_user_at ON bookmarks(user_id, bookmarked_at DESC);
  CREATE INDEX IF NOT EXISTS idx_exclusion_rules_user_created ON exclusion_rules(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_dismissed_user_at ON dismissed_articles(user_id, dismissed_at DESC);
`;

export class UserScopedSqliteNewsRepository implements NewsRepository {
  constructor(
    private readonly parent: SqliteNewsRepository,
    private readonly userId: string
  ) {}

  private get db(): DatabaseSync {
    return this.parent.getDatabase();
  }

  async getEvents(): Promise<InteractionEvent[]> {
    const rows = this.db
      .prepare(
        `SELECT user_id, id, article_id, keywords_json, weight, type, timestamp, compacted
         FROM interaction_events
         WHERE user_id = ?
         ORDER BY timestamp ASC`
      )
      .all(this.userId) as unknown as EventRow[];
    return rows.map(rowToEvent);
  }

  async addEvent(event: InteractionEvent): Promise<boolean> {
    const inserted = this.parent.runInTransaction(() => {
      if (event.type === 'click' && !event.articleId.startsWith('compacted:')) {
        const alreadyRead =
          this.db
            .prepare('SELECT 1 FROM read_articles WHERE user_id = ? AND article_id = ? LIMIT 1')
            .get(this.userId, event.articleId) !== undefined ||
          this.db
            .prepare(
              `SELECT 1 FROM interaction_events
               WHERE user_id = ? AND article_id = ? AND type = 'click' LIMIT 1`
            )
            .get(this.userId, event.articleId) !== undefined;
        if (alreadyRead) {
          return false;
        }
      } else if (event.type === 'like' || event.type === 'bookmark') {
        const alreadyRecorded =
          this.db
            .prepare(
              `SELECT 1 FROM interaction_events
               WHERE user_id = ? AND article_id = ? AND type = ? LIMIT 1`
            )
            .get(this.userId, event.articleId, event.type) !== undefined;
        if (alreadyRecorded) {
          return false;
        }
      }

      this.db
        .prepare(
          `INSERT INTO interaction_events (user_id, id, article_id, keywords_json, weight, type, timestamp, compacted)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(user_id, id) DO UPDATE SET
             article_id = excluded.article_id,
             keywords_json = excluded.keywords_json,
             weight = excluded.weight,
             type = excluded.type,
             timestamp = excluded.timestamp`
        )
        .run(
          this.userId,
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
            `INSERT INTO read_articles (user_id, article_id, read_at)
             VALUES (?, ?, ?)
             ON CONFLICT(user_id, article_id) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)`
          )
          .run(this.userId, event.articleId, event.timestamp);
      }

      return true;
    });
    if (inserted) {
      this.parent.maybeScheduleMaintenance();
    }
    return inserted;
  }

  async removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void> {
    this.db
      .prepare('DELETE FROM interaction_events WHERE user_id = ? AND article_id = ? AND type = ?')
      .run(this.userId, articleId, type);
  }

  async updateEventKeywords(eventId: string, keywords: string[]): Promise<void> {
    const cleaned = keywords.map((k) => k.trim()).filter((k) => k.length > 0);
    if (cleaned.length === 0) return;
    this.db
      .prepare('UPDATE interaction_events SET keywords_json = ? WHERE user_id = ? AND id = ?')
      .run(JSON.stringify(cleaned), this.userId, eventId);
  }

  async clearEvents(): Promise<void> {
    this.parent.runInTransaction(() => {
      this.db.prepare('DELETE FROM interaction_events WHERE user_id = ?').run(this.userId);
      this.db.prepare('DELETE FROM read_articles WHERE user_id = ?').run(this.userId);
    });
  }

  async renameKeyword(oldKeyword: string, newDisplayLabel: string): Promise<void> {
    const oldNorm = normalizeKeyword(oldKeyword);
    const trimmedNew = newDisplayLabel.trim();
    const newNorm = normalizeKeyword(trimmedNew);
    if (!oldNorm || !newNorm) return;

    this.parent.runInTransaction(() => {
      const eventRows = this.db
        .prepare(
          `SELECT user_id, id, article_id, keywords_json, weight, type, timestamp, compacted
           FROM interaction_events
           WHERE user_id = ?`
        )
        .all(this.userId) as unknown as EventRow[];

      const updateEvent = this.db.prepare(
        'UPDATE interaction_events SET article_id = ?, keywords_json = ? WHERE user_id = ? AND id = ?'
      );
      for (const row of eventRows) {
        const event = rowToEvent(row);
        const migrated = migrateEventForRename(event, oldNorm, newNorm, trimmedNew);
        if (migrated) {
          updateEvent.run(
            migrated.articleId,
            JSON.stringify(migrated.keywords),
            this.userId,
            migrated.id
          );
        }
      }

      const oldRuleRow = this.db
        .prepare(
          `SELECT keyword, display_label, status, updated_at
           FROM keyword_rules
           WHERE user_id = ? AND keyword = ?`
        )
        .get(this.userId, oldNorm) as KeywordRuleRow | undefined;
      if (oldRuleRow) {
        const existingNewRow =
          oldNorm === newNorm
            ? oldRuleRow
            : (this.db
                .prepare(
                  `SELECT keyword, display_label, status, updated_at
                   FROM keyword_rules
                   WHERE user_id = ? AND keyword = ?`
                )
                .get(this.userId, newNorm) as KeywordRuleRow | undefined);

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
          this.db
            .prepare('DELETE FROM keyword_rules WHERE user_id = ? AND keyword = ?')
            .run(this.userId, oldNorm);
        }
        if (resolved) {
          this.db
            .prepare(
              `INSERT INTO keyword_rules (user_id, keyword, display_label, status, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(user_id, keyword) DO UPDATE SET
                 display_label = excluded.display_label,
                 status = excluded.status,
                 updated_at = excluded.updated_at`
            )
            .run(
              this.userId,
              resolved.keyword,
              resolved.displayLabel,
              resolved.status,
              resolved.updatedAt
            );
        }
      }

      const exRows = this.db
        .prepare(
          `SELECT id, target_keyword, target_display_label, exclude_phrase, created_at
           FROM exclusion_rules
           WHERE user_id = ? AND target_keyword = ?`
        )
        .all(this.userId, oldNorm) as unknown as ExclusionRuleRow[];

      const updateEx = this.db.prepare(
        `UPDATE exclusion_rules
         SET target_keyword = ?, target_display_label = ?
         WHERE user_id = ? AND id = ?`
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
            this.userId,
            migrated.id
          );
        }
      }
    });
  }

  async deleteKeyword(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) return;

    this.parent.runInTransaction(() => {
      const eventRows = this.db
        .prepare(
          `SELECT user_id, id, article_id, keywords_json, weight, type, timestamp, compacted
           FROM interaction_events
           WHERE user_id = ?`
        )
        .all(this.userId) as unknown as EventRow[];

      const deleteEvent = this.db.prepare(
        'DELETE FROM interaction_events WHERE user_id = ? AND id = ?'
      );
      const updateEvent = this.db.prepare(
        'UPDATE interaction_events SET keywords_json = ? WHERE user_id = ? AND id = ?'
      );

      for (const row of eventRows) {
        const event = rowToEvent(row);
        const migrated = migrateEventForDelete(event, norm);
        if (migrated.action === 'delete') {
          deleteEvent.run(this.userId, event.id);
        } else if (migrated.action === 'update') {
          updateEvent.run(JSON.stringify(migrated.event.keywords), this.userId, migrated.event.id);
        }
      }

      this.db
        .prepare('DELETE FROM keyword_rules WHERE user_id = ? AND keyword = ?')
        .run(this.userId, norm);
    });
  }

  async getBookmarks(): Promise<BookmarkedArticle[]> {
    const rows = this.db
      .prepare(
        `SELECT article_id, article_json, bookmarked_at
         FROM bookmarks
         WHERE user_id = ?
         ORDER BY bookmarked_at DESC`
      )
      .all(this.userId) as unknown as BookmarkRow[];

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
        `INSERT INTO bookmarks (user_id, article_id, article_json, bookmarked_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, article_id) DO UPDATE SET
           article_json = excluded.article_json,
           bookmarked_at = excluded.bookmarked_at`
      )
      .run(
        this.userId,
        bookmark.articleId,
        JSON.stringify(bookmark.article),
        bookmark.bookmarkedAt
      );
  }

  async removeBookmark(articleId: string): Promise<void> {
    this.db
      .prepare('DELETE FROM bookmarks WHERE user_id = ? AND article_id = ?')
      .run(this.userId, articleId);
  }

  async getKeywordRules(): Promise<KeywordRule[]> {
    const rows = this.db
      .prepare(
        'SELECT keyword, display_label, status, updated_at FROM keyword_rules WHERE user_id = ?'
      )
      .all(this.userId) as unknown as KeywordRuleRow[];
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
        `INSERT INTO keyword_rules (user_id, keyword, display_label, status, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, keyword) DO UPDATE SET
           display_label = excluded.display_label,
           status = excluded.status,
           updated_at = excluded.updated_at`
      )
      .run(
        this.userId,
        normalized.keyword,
        normalized.displayLabel,
        normalized.status,
        normalized.updatedAt
      );
  }

  async deleteKeywordRule(keyword: string): Promise<void> {
    const norm = normalizeKeyword(keyword);
    if (!norm) return;
    this.db
      .prepare('DELETE FROM keyword_rules WHERE user_id = ? AND keyword = ?')
      .run(this.userId, norm);
  }

  async getExclusionRules(): Promise<ExclusionRule[]> {
    const rows = this.db
      .prepare(
        `SELECT id, target_keyword, target_display_label, exclude_phrase, created_at
         FROM exclusion_rules
         WHERE user_id = ?
         ORDER BY created_at DESC`
      )
      .all(this.userId) as unknown as ExclusionRuleRow[];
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
        `INSERT INTO exclusion_rules (user_id, id, target_keyword, target_display_label, exclude_phrase, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO UPDATE SET
           target_keyword = excluded.target_keyword,
           target_display_label = excluded.target_display_label,
           exclude_phrase = excluded.exclude_phrase,
           created_at = excluded.created_at`
      )
      .run(
        this.userId,
        normalized.id,
        normalized.targetKeyword ?? null,
        normalized.targetDisplayLabel ?? null,
        normalized.excludePhrase,
        normalized.createdAt
      );
  }

  async deleteExclusionRule(id: string): Promise<void> {
    this.db
      .prepare('DELETE FROM exclusion_rules WHERE user_id = ? AND id = ?')
      .run(this.userId, id);
  }

  async getDismissedArticleIds(): Promise<string[]> {
    const rows = this.db
      .prepare(
        'SELECT article_id FROM dismissed_articles WHERE user_id = ? ORDER BY dismissed_at DESC'
      )
      .all(this.userId) as unknown as Array<{ article_id: string }>;
    return rows.map((r) => r.article_id);
  }

  async addDismissedArticleId(articleId: string): Promise<void> {
    const trimmed = articleId.trim();
    if (!trimmed) return;
    this.db
      .prepare(
        `INSERT INTO dismissed_articles (user_id, article_id, dismissed_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, article_id) DO UPDATE SET dismissed_at = excluded.dismissed_at`
      )
      .run(this.userId, trimmed, Date.now());
    this.parent.maybeScheduleMaintenance();
  }

  async clearDismissedArticleIds(): Promise<void> {
    this.db.prepare('DELETE FROM dismissed_articles WHERE user_id = ?').run(this.userId);
  }

  async getSettings(): Promise<UserSettings> {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE user_id = ? AND key = ?')
      .get(this.userId, 'user-settings') as { value_json: string } | undefined;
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
        `INSERT INTO settings (user_id, key, value_json)
         VALUES (?, 'user-settings', ?)
         ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run(this.userId, JSON.stringify(clean));
  }

  async getReadArticleIds(): Promise<string[]> {
    const rows = this.db
      .prepare(
        `SELECT article_id FROM read_articles
         WHERE user_id = ?
         ORDER BY read_at DESC
         LIMIT ?`
      )
      .all(this.userId, MAX_READ_ARTICLES) as unknown as Array<{ article_id: string }>;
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
    this.parent.runInTransaction(() => {
      const insertEvent = this.db.prepare(
        `INSERT OR IGNORE INTO interaction_events (user_id, id, article_id, keywords_json, weight, type, timestamp, compacted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
      );
      const insertRead = this.db.prepare(
        `INSERT OR IGNORE INTO read_articles (user_id, article_id, read_at) VALUES (?, ?, ?)`
      );
      for (const ev of snapshot.events) {
        insertEvent.run(
          this.userId,
          ev.id,
          ev.articleId,
          JSON.stringify(ev.keywords),
          ev.weight,
          ev.type,
          ev.timestamp
        );
        if (ev.type === 'click') {
          insertRead.run(this.userId, ev.articleId, ev.timestamp);
        }
      }
      for (const id of snapshot.readArticleIds) {
        insertRead.run(this.userId, id, Date.now());
      }

      const insertBookmark = this.db.prepare(
        `INSERT OR IGNORE INTO bookmarks (user_id, article_id, article_json, bookmarked_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const bm of snapshot.bookmarks) {
        insertBookmark.run(this.userId, bm.articleId, JSON.stringify(bm.article), bm.bookmarkedAt);
      }

      const insertRule = this.db.prepare(
        `INSERT OR IGNORE INTO keyword_rules (user_id, keyword, display_label, status, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const rule of snapshot.rules) {
        const norm = normalizeKeywordRule(rule);
        if (norm) {
          insertRule.run(this.userId, norm.keyword, norm.displayLabel, norm.status, norm.updatedAt);
        }
      }

      const insertEx = this.db.prepare(
        `INSERT OR IGNORE INTO exclusion_rules (user_id, id, target_keyword, target_display_label, exclude_phrase, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const rule of snapshot.exclusionRules) {
        const norm = normalizeExclusionRule(rule);
        if (norm) {
          insertEx.run(
            this.userId,
            norm.id,
            norm.targetKeyword ?? null,
            norm.targetDisplayLabel ?? null,
            norm.excludePhrase,
            norm.createdAt
          );
        }
      }

      const insertDismissed = this.db.prepare(
        `INSERT OR IGNORE INTO dismissed_articles (user_id, article_id, dismissed_at) VALUES (?, ?, ?)`
      );
      const now = Date.now();
      for (const id of snapshot.dismissedArticleIds) {
        if (id.trim()) insertDismissed.run(this.userId, id.trim(), now);
      }

      const cleanSettings = sanitizeSettings(snapshot.settings);
      this.db
        .prepare(
          `INSERT INTO settings (user_id, key, value_json)
           VALUES (?, 'user-settings', ?)
           ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json`
        )
        .run(this.userId, JSON.stringify(cleanSettings));
    });

    this.parent.runMaintenance(Date.now());
  }
}

export class SqliteNewsRepository {
  private readonly db: DatabaseSync;
  private readonly dbFilePath: string;
  private writesSinceMaintenance = 0;
  private lastMaintenanceAt = 0;

  constructor(dbFilePath: string) {
    this.dbFilePath = dbFilePath;
    if (dbFilePath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
    }
    this.db = new DatabaseSync(dbFilePath);
    this.initSchema();
  }

  getDatabase(): DatabaseSync {
    return this.db;
  }

  forUser(userId: string): UserScopedSqliteNewsRepository {
    return new UserScopedSqliteNewsRepository(this, userId);
  }

  private tableExists(tableName: string): boolean {
    const row = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
      .get(tableName) as { name: string } | undefined;
    return Boolean(row);
  }

  private tableHasColumn(tableName: string, columnName: string): boolean {
    if (!this.tableExists(tableName)) return false;
    const rows = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as unknown as Array<{
      name: string;
    }>;
    return rows.some((col) => col.name === columnName);
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA auto_vacuum = INCREMENTAL;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -8000;
    `);

    const hasLegacyEvents = this.tableExists('interaction_events');
    const isLegacyV1 = hasLegacyEvents && !this.tableHasColumn('interaction_events', 'user_id');

    if (isLegacyV1) {
      this.migrateLegacyV1ToV2();
    } else {
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.db.exec(AUTH_TABLES_DDL);
      this.db.exec(USER_TABLES_DDL);
      this.db.exec(USER_INDEXES_DDL);
      this.db.exec(SHARED_CACHE_TABLES_DDL);
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    }
  }

  private migrateLegacyV1ToV2(): void {
    if (this.dbFilePath !== ':memory:' && fs.existsSync(this.dbFilePath)) {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      const backupPath = `${this.dbFilePath}.pre-multiuser-${compactBackupTimestamp()}.bak`;
      fs.copyFileSync(this.dbFilePath, backupPath);
    }

    // Must be set outside the transaction in SQLite.
    this.db.exec('PRAGMA foreign_keys = OFF;');

    const seedUsername = normalizeUsername(process.env.ZNEWS_MIGRATION_USERNAME?.trim() || 'madgf');
    const seedEmail = normalizeEmail(
      process.env.ZNEWS_MIGRATION_EMAIL?.trim() || 'zebra0303@gmail.com'
    );
    const seedPassword = process.env.ZNEWS_MIGRATION_PASSWORD?.trim() || '1234';
    const seedPasswordHash = hashPasswordSync(seedPassword);
    const nowMs = Date.now();
    const seedUserId = generateId();

    this.runInTransaction(() => {
      this.db.exec(AUTH_TABLES_DDL);

      const existingSeed = this.db
        .prepare('SELECT id FROM users WHERE username = ? OR email = ? LIMIT 1')
        .get(seedUsername, seedEmail) as { id: string } | undefined;

      const ownerUserId = existingSeed?.id ?? seedUserId;
      if (!existingSeed) {
        this.db
          .prepare(
            `INSERT INTO users (id, username, email, password_hash, role, must_change_password, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'admin', 1, ?, ?)`
          )
          .run(ownerUserId, seedUsername, seedEmail, seedPasswordHash, nowMs, nowMs);
      }

      const tableSpecs: Array<{
        name: string;
        createV2Sql: string;
        copySql: string;
      }> = [
        {
          name: 'interaction_events',
          createV2Sql: `
            CREATE TABLE interaction_events_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              id TEXT NOT NULL,
              article_id TEXT NOT NULL,
              keywords_json TEXT NOT NULL,
              weight REAL NOT NULL,
              type TEXT NOT NULL,
              timestamp INTEGER NOT NULL,
              compacted INTEGER NOT NULL DEFAULT 0,
              PRIMARY KEY (user_id, id)
            );
          `,
          copySql: `
            INSERT INTO interaction_events_v2 (user_id, id, article_id, keywords_json, weight, type, timestamp, compacted)
            SELECT ?, id, article_id, keywords_json, weight, type, timestamp, compacted
            FROM interaction_events;
          `,
        },
        {
          name: 'read_articles',
          createV2Sql: `
            CREATE TABLE read_articles_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              article_id TEXT NOT NULL,
              read_at INTEGER NOT NULL,
              PRIMARY KEY (user_id, article_id)
            );
          `,
          copySql: `
            INSERT INTO read_articles_v2 (user_id, article_id, read_at)
            SELECT ?, article_id, read_at
            FROM read_articles;
          `,
        },
        {
          name: 'bookmarks',
          createV2Sql: `
            CREATE TABLE bookmarks_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              article_id TEXT NOT NULL,
              article_json TEXT NOT NULL,
              bookmarked_at INTEGER NOT NULL,
              PRIMARY KEY (user_id, article_id)
            );
          `,
          copySql: `
            INSERT INTO bookmarks_v2 (user_id, article_id, article_json, bookmarked_at)
            SELECT ?, article_id, article_json, bookmarked_at
            FROM bookmarks;
          `,
        },
        {
          name: 'keyword_rules',
          createV2Sql: `
            CREATE TABLE keyword_rules_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              keyword TEXT NOT NULL,
              display_label TEXT NOT NULL,
              status TEXT NOT NULL,
              updated_at INTEGER NOT NULL,
              PRIMARY KEY (user_id, keyword)
            );
          `,
          copySql: `
            INSERT INTO keyword_rules_v2 (user_id, keyword, display_label, status, updated_at)
            SELECT ?, keyword, display_label, status, updated_at
            FROM keyword_rules;
          `,
        },
        {
          name: 'exclusion_rules',
          createV2Sql: `
            CREATE TABLE exclusion_rules_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              id TEXT NOT NULL,
              target_keyword TEXT,
              target_display_label TEXT,
              exclude_phrase TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              PRIMARY KEY (user_id, id)
            );
          `,
          copySql: `
            INSERT INTO exclusion_rules_v2 (user_id, id, target_keyword, target_display_label, exclude_phrase, created_at)
            SELECT ?, id, target_keyword, target_display_label, exclude_phrase, created_at
            FROM exclusion_rules;
          `,
        },
        {
          name: 'dismissed_articles',
          createV2Sql: `
            CREATE TABLE dismissed_articles_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              article_id TEXT NOT NULL,
              dismissed_at INTEGER NOT NULL,
              PRIMARY KEY (user_id, article_id)
            );
          `,
          copySql: `
            INSERT INTO dismissed_articles_v2 (user_id, article_id, dismissed_at)
            SELECT ?, article_id, dismissed_at
            FROM dismissed_articles;
          `,
        },
        {
          name: 'settings',
          createV2Sql: `
            CREATE TABLE settings_v2 (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              key TEXT NOT NULL,
              value_json TEXT NOT NULL,
              PRIMARY KEY (user_id, key)
            );
          `,
          copySql: `
            INSERT INTO settings_v2 (user_id, key, value_json)
            SELECT ?, key, value_json
            FROM settings;
          `,
        },
      ];

      for (const spec of tableSpecs) {
        this.db.exec(`DROP TABLE IF EXISTS ${spec.name}_v2;`);
        this.db.exec(spec.createV2Sql);
        if (this.tableExists(spec.name)) {
          this.db.prepare(spec.copySql).run(ownerUserId);
          this.db.exec(`DROP TABLE ${spec.name};`);
        }
        this.db.exec(`ALTER TABLE ${spec.name}_v2 RENAME TO ${spec.name};`);
      }

      this.db.exec(USER_INDEXES_DDL);
      this.db.exec(SHARED_CACHE_TABLES_DDL);
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    });

    this.db.exec('PRAGMA foreign_keys = ON;');
    const fkIssues = this.db.prepare('PRAGMA foreign_key_check').all();
    if (fkIssues.length > 0) {
      throw new Error(
        `Foreign key check failed after multi-user migration: ${JSON.stringify(fkIssues)}`
      );
    }
  }

  runInTransaction<T>(fn: () => T): T {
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

  maybeScheduleMaintenance(): void {
    this.writesSinceMaintenance += 1;
    const nowMs = Date.now();
    const timeDue =
      this.lastMaintenanceAt > 0 && nowMs - this.lastMaintenanceAt >= MAINTENANCE_TIME_INTERVAL_MS;
    if (this.writesSinceMaintenance >= MAINTENANCE_WRITE_INTERVAL || timeDue) {
      this.writesSinceMaintenance = 0;
      this.runMaintenance(nowMs);
    }
  }

  // --- Auth: Users ---

  createUser(input: {
    username: string;
    email: string;
    passwordHash: string | null;
    role?: UserRole;
    mustChangePassword?: boolean;
    nowMs?: number;
  }): UserRecord {
    const id = generateId();
    const username = normalizeUsername(input.username);
    const email = normalizeEmail(input.email);
    const role: UserRole = input.role === 'admin' ? 'admin' : 'user';
    const mustChange = input.mustChangePassword ? 1 : 0;
    const nowMs = input.nowMs ?? Date.now();

    this.db
      .prepare(
        `INSERT INTO users (id, username, email, password_hash, role, must_change_password, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, username, email, input.passwordHash, role, mustChange, nowMs, nowMs);

    return {
      id,
      username,
      email,
      passwordHash: input.passwordHash,
      role,
      mustChangePassword: mustChange === 1,
      createdAt: nowMs,
      updatedAt: nowMs,
    };
  }

  getUserById(userId: string): UserRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, username, email, password_hash, role, must_change_password, created_at, updated_at
         FROM users WHERE id = ? LIMIT 1`
      )
      .get(userId) as UserRow | undefined;
    return row ? rowToUser(row) : null;
  }

  getUserByUsername(username: string): UserRecord | null {
    const normalized = normalizeUsername(username);
    if (!normalized) return null;
    const row = this.db
      .prepare(
        `SELECT id, username, email, password_hash, role, must_change_password, created_at, updated_at
         FROM users WHERE username = ? LIMIT 1`
      )
      .get(normalized) as UserRow | undefined;
    return row ? rowToUser(row) : null;
  }

  getUserByEmail(email: string): UserRecord | null {
    const normalized = normalizeEmail(email);
    if (!normalized) return null;
    const row = this.db
      .prepare(
        `SELECT id, username, email, password_hash, role, must_change_password, created_at, updated_at
         FROM users WHERE email = ? LIMIT 1`
      )
      .get(normalized) as UserRow | undefined;
    return row ? rowToUser(row) : null;
  }

  getUserByIdentifier(identifier: string): UserRecord | null {
    const normalized = identifier.trim().toLowerCase();
    if (!normalized) return null;
    const row = this.db
      .prepare(
        `SELECT id, username, email, password_hash, role, must_change_password, created_at, updated_at
         FROM users WHERE username = ? OR email = ? LIMIT 1`
      )
      .get(normalized, normalized) as UserRow | undefined;
    return row ? rowToUser(row) : null;
  }

  updateUserPassword(
    userId: string,
    passwordHash: string,
    mustChangePassword = false,
    nowMs: number = Date.now()
  ): void {
    this.db
      .prepare(
        `UPDATE users
         SET password_hash = ?, must_change_password = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(passwordHash, mustChangePassword ? 1 : 0, nowMs, userId);
  }

  // --- Auth: OAuth Accounts ---

  findOAuthAccount(provider: 'google', providerAccountId: string): OAuthAccountRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, provider, provider_account_id, user_id, email, created_at
         FROM oauth_accounts
         WHERE provider = ? AND provider_account_id = ?
         LIMIT 1`
      )
      .get(provider, providerAccountId) as OAuthAccountRow | undefined;
    return row ? rowToOAuthAccount(row) : null;
  }

  hasGoogleLinked(userId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM oauth_accounts
         WHERE user_id = ? AND provider = 'google'
         LIMIT 1`
      )
      .get(userId);
    return row !== undefined;
  }

  linkOAuthAccount(input: {
    provider: 'google';
    providerAccountId: string;
    userId: string;
    email: string;
    nowMs?: number;
  }): void {
    const nowMs = input.nowMs ?? Date.now();
    this.db
      .prepare(
        `INSERT INTO oauth_accounts (id, provider, provider_account_id, user_id, email, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, provider_account_id) DO UPDATE SET
           email = excluded.email`
      )
      .run(
        generateId(),
        input.provider,
        input.providerAccountId,
        input.userId,
        normalizeEmail(input.email),
        nowMs
      );
  }

  createUserWithOAuth(input: {
    email: string;
    provider: 'google';
    providerAccountId: string;
    preferredBaseUsername?: string;
    nowMs?: number;
  }): UserRecord {
    const email = normalizeEmail(input.email);
    const nowMs = input.nowMs ?? Date.now();
    const base = input.preferredBaseUsername
      ? deriveUsernameBaseFromEmail(`${input.preferredBaseUsername}@local`)
      : deriveUsernameBaseFromEmail(email);

    return this.runInTransaction(() => {
      let username = base;
      let suffix = 2;
      while (
        this.db.prepare('SELECT 1 FROM users WHERE username = ? LIMIT 1').get(username) !==
        undefined
      ) {
        const suffixStr = `_${suffix}`;
        username = `${base.slice(0, 24 - suffixStr.length)}${suffixStr}`;
        suffix += 1;
      }

      const user = this.createUser({
        username,
        email,
        passwordHash: null,
        role: 'user',
        mustChangePassword: false,
        nowMs,
      });

      this.linkOAuthAccount({
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        userId: user.id,
        email,
        nowMs,
      });

      return user;
    });
  }

  toAuthUser(user: UserRecord): AuthUser {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      hasPassword: Boolean(user.passwordHash),
      hasGoogleLinked: this.hasGoogleLinked(user.id),
      createdAt: user.createdAt,
    };
  }

  // --- Auth: Sessions ---

  createSession(userId: string, tokenHash: string, nowMs: number, ttlMs: number): SessionRecord {
    const id = generateId();
    const expiresAt = nowMs + ttlMs;
    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, created_at, last_active_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, userId, tokenHash, nowMs, nowMs, expiresAt);

    return {
      id,
      userId,
      tokenHash,
      createdAt: nowMs,
      lastActiveAt: nowMs,
      expiresAt,
    };
  }

  getSessionWithUser(
    tokenHash: string,
    nowMs: number
  ): { session: SessionRecord; user: UserRecord } | null {
    const row = this.db
      .prepare(
        `SELECT
           s.id AS s_id,
           s.user_id AS s_user_id,
           s.token_hash AS s_token_hash,
           s.created_at AS s_created_at,
           s.last_active_at AS s_last_active_at,
           s.expires_at AS s_expires_at,
           u.id AS u_id,
           u.username AS u_username,
           u.email AS u_email,
           u.password_hash AS u_password_hash,
           u.role AS u_role,
           u.must_change_password AS u_must_change_password,
           u.created_at AS u_created_at,
           u.updated_at AS u_updated_at
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?
         LIMIT 1`
      )
      .get(tokenHash, nowMs) as
      | {
          s_id: string;
          s_user_id: string;
          s_token_hash: string;
          s_created_at: number;
          s_last_active_at: number;
          s_expires_at: number;
          u_id: string;
          u_username: string;
          u_email: string;
          u_password_hash: string | null;
          u_role: string;
          u_must_change_password: number;
          u_created_at: number;
          u_updated_at: number;
        }
      | undefined;

    if (!row) return null;

    return {
      session: rowToSession({
        id: row.s_id,
        user_id: row.s_user_id,
        token_hash: row.s_token_hash,
        created_at: row.s_created_at,
        last_active_at: row.s_last_active_at,
        expires_at: row.s_expires_at,
      }),
      user: rowToUser({
        id: row.u_id,
        username: row.u_username,
        email: row.u_email,
        password_hash: row.u_password_hash,
        role: row.u_role,
        must_change_password: row.u_must_change_password,
        created_at: row.u_created_at,
        updated_at: row.u_updated_at,
      }),
    };
  }

  touchSession(sessionId: string, nowMs: number, ttlMs: number): void {
    this.db
      .prepare('UPDATE sessions SET last_active_at = ?, expires_at = ? WHERE id = ?')
      .run(nowMs, nowMs + ttlMs, sessionId);
  }

  deleteSessionByTokenHash(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteOtherUserSessions(userId: string, keepSessionId: string): void {
    this.db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?')
      .run(userId, keepSessionId);
  }

  deleteAllUserSessions(userId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  pruneExpiredSessions(nowMs: number = Date.now()): number {
    const res = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs);
    return Number(res.changes ?? 0);
  }

  // --- Auth: One-Time Mobile Transfer Codes ---

  createAuthTransferCode(input: {
    codeHash: string;
    userId: string;
    nonceChallenge: string;
    returnTo: string;
    nowMs?: number;
    ttlMs?: number;
  }): void {
    const nowMs = input.nowMs ?? Date.now();
    const ttlMs = input.ttlMs ?? 60_000;
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM auth_transfer_codes WHERE expires_at <= ?').run(nowMs);
      this.db
        .prepare(
          `INSERT INTO auth_transfer_codes (code_hash, user_id, nonce_challenge, return_to, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.codeHash,
          input.userId,
          input.nonceChallenge,
          input.returnTo,
          nowMs,
          nowMs + ttlMs
        );
    });
  }

  consumeAuthTransferCode(
    codeHash: string,
    nowMs: number = Date.now()
  ): { userId: string; nonceChallenge: string; returnTo: string } | null {
    return this.runInTransaction(() => {
      const row = this.db
        .prepare(
          `SELECT user_id, nonce_challenge, return_to, expires_at
           FROM auth_transfer_codes
           WHERE code_hash = ?
           LIMIT 1`
        )
        .get(codeHash) as
        | {
            user_id: string;
            nonce_challenge: string;
            return_to: string;
            expires_at: number;
          }
        | undefined;

      if (!row) return null;

      // Always delete immediately so every transfer code is strictly single-use
      this.db.prepare('DELETE FROM auth_transfer_codes WHERE code_hash = ?').run(codeHash);

      if (row.expires_at <= nowMs) {
        return null;
      }

      return {
        userId: row.user_id,
        nonceChallenge: row.nonce_challenge,
        returnTo: row.return_to,
      };
    });
  }

  /**
   * Atomically consumes the latest valid transfer code bound to a given app-generated
   * `nonce_challenge` (used as an automatic `onResume` fallback if the browser blocks
   * custom-scheme deep links and the user closes the Custom Tab).
   */
  consumeAuthTransferCodeByNonceChallenge(
    nonceChallenge: string,
    nowMs: number = Date.now()
  ): { userId: string; returnTo: string } | null {
    return this.runInTransaction(() => {
      const row = this.db
        .prepare(
          `SELECT user_id, return_to, expires_at
           FROM auth_transfer_codes
           WHERE nonce_challenge = ?
           ORDER BY created_at DESC
           LIMIT 1`
        )
        .get(nonceChallenge) as
        | {
            user_id: string;
            return_to: string;
            expires_at: number;
          }
        | undefined;

      if (!row) return null;

      this.db
        .prepare('DELETE FROM auth_transfer_codes WHERE nonce_challenge = ?')
        .run(nonceChallenge);

      if (row.expires_at <= nowMs) {
        return null;
      }

      return {
        userId: row.user_id,
        returnTo: row.return_to,
      };
    });
  }

  // --- Shared Global Article Caches ---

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

  // --- Per-User & Global Maintenance ---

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
      const sessionRes = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs);
      const prunedExpiredSessions = Number(sessionRes.changes ?? 0);

      this.db.prepare('DELETE FROM auth_transfer_codes WHERE expires_at <= ?').run(nowMs);

      const pruneRes = this.db
        .prepare('DELETE FROM interaction_events WHERE timestamp < ?')
        .run(retentionCutoff);
      const prunedAncientEvents = Number(pruneRes.changes ?? 0);

      const candidates = this.db
        .prepare(
          `SELECT user_id, id, article_id, keywords_json, weight, type, timestamp, compacted
           FROM interaction_events
           WHERE compacted = 0 AND timestamp < ? AND timestamp >= ?`
        )
        .all(hotCutoff, retentionCutoff) as unknown as EventRow[];

      const buckets = new Map<
        string,
        {
          userId: string;
          id: string;
          dayKey: string;
          noonMs: number;
          displayLabel: string;
          weight: number;
          sign: 'pos' | 'neg';
          latestTs: number;
        }
      >();

      const deleteStmt = this.db.prepare(
        'DELETE FROM interaction_events WHERE user_id = ? AND id = ?'
      );

      for (const row of candidates) {
        const keywords = parseKeywordsJson(row.keywords_json);
        const { dayKey, noonMs } = utcDayKey(row.timestamp);
        const sign: 'pos' | 'neg' = row.weight >= 0 ? 'pos' : 'neg';
        const seen = new Set<string>();

        for (const rawKw of keywords) {
          const norm = normalizeKeyword(rawKw);
          if (!norm || seen.has(norm)) continue;
          seen.add(norm);

          const bucketId = `cmp_${row.user_id}_${dayKey}_${sign}_${norm}`;
          const existing = buckets.get(bucketId);
          if (existing) {
            existing.weight += row.weight;
            if (row.timestamp >= existing.latestTs) {
              existing.latestTs = row.timestamp;
              existing.displayLabel = rawKw.trim();
            }
          } else {
            buckets.set(bucketId, {
              userId: row.user_id,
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

        deleteStmt.run(row.user_id, row.id);
      }

      const selectExistingBucket = this.db.prepare(
        'SELECT weight FROM interaction_events WHERE user_id = ? AND id = ?'
      );
      const upsertBucket = this.db.prepare(
        `INSERT INTO interaction_events (user_id, id, article_id, keywords_json, weight, type, timestamp, compacted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(user_id, id) DO UPDATE SET
           weight = excluded.weight,
           keywords_json = excluded.keywords_json`
      );

      for (const bucket of buckets.values()) {
        const existing = selectExistingBucket.get(bucket.userId, bucket.id) as
          { weight: number } | undefined;
        const totalWeight = (existing?.weight ?? 0) + bucket.weight;
        upsertBucket.run(
          bucket.userId,
          bucket.id,
          `compacted:${bucket.dayKey}`,
          JSON.stringify([bucket.displayLabel]),
          totalWeight,
          bucket.sign === 'pos' ? 'click' : 'dislike',
          bucket.noonMs
        );
      }

      // Cap read_articles and dismissed_articles independently per user
      this.db
        .prepare(
          `DELETE FROM read_articles
           WHERE (user_id, article_id) IN (
             SELECT user_id, article_id FROM (
               SELECT user_id, article_id,
                      ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY read_at DESC) AS rn
               FROM read_articles
             )
             WHERE rn > ?
           )`
        )
        .run(maxReads);

      this.db
        .prepare(
          `DELETE FROM dismissed_articles
           WHERE (user_id, article_id) IN (
             SELECT user_id, article_id FROM (
               SELECT user_id, article_id,
                      ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY dismissed_at DESC) AS rn
               FROM dismissed_articles
             )
             WHERE rn > ?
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
        prunedExpiredSessions,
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

export function resetServerRepositoryForTests(): void {
  if (globalForSqlite.__znewsSqliteRepo) {
    try {
      globalForSqlite.__znewsSqliteRepo.close();
    } catch {
      // Ignore already-closed DB handle in tests.
    }
    delete globalForSqlite.__znewsSqliteRepo;
  }
}
