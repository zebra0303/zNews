# zNews Multi-User Auth, `madgf` Migration, 7-Day Sliding Sessions & Google OAuth Design Spec

- **Date**: 2026-12-29
- **Status**: Approved
- **Decisions**:
  - **Auth implementation**: Custom DB-backed sessions + Node.js `node:crypto` `scrypt` password hashing + direct Google OAuth 2.0 (Authorization Code + PKCE).
  - **Mobile app scope**: Web-first (no changes to `mobile/` in this phase). Standard ID/email/password login works inside the Android WebView; Chrome Custom Tabs + deep link Google OAuth will be handled separately later.
  - **Google OAuth linking**: Auto-link verified Google email (`email_verified === true`) to an existing account with the same email (e.g., `zebra0303@gmail.com`). For new Google accounts, auto-generate a unique username from the email local part and start immediately.
  - **Admin route & legacy password**: Keep `/admin` as each signed-in user's personal management console (Top 30 keywords, exclusions, themes, algorithm settings, and account/password security). Remove `ADMIN_PASSWORD`. Grant `role = 'admin'` to the migrated `madgf` account.

---

## 1. Multi-User SQLite Schema (v2, `PRAGMA user_version = 2`)

### 1.1 Auth Tables
- `users`: `id`, `username` (UNIQUE, lowercase), `email` (UNIQUE, lowercase), `password_hash` (nullable for Google-only accounts), `role` (`'admin' | 'user'`), `must_change_password` (integer flag `0 | 1`), `created_at`, `updated_at`.
- `oauth_accounts`: `id`, `provider` (`'google'`), `provider_account_id` (Google `sub`), `user_id` (FK → `users.id` ON DELETE CASCADE), `email`, `created_at`. `UNIQUE(provider, provider_account_id)`.
- `sessions`: `id`, `user_id` (FK → `users.id` ON DELETE CASCADE), `token_hash` (SHA-256 hex, UNIQUE), `created_at`, `last_active_at`, `expires_at`.

### 1.2 User-Scoped Personalization Tables
All 7 tables include `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE` and composite keys/indexes scoped by `user_id`:
- `interaction_events` — PK `(user_id, id)`
- `read_articles` — PK `(user_id, article_id)`
- `bookmarks` — PK `(user_id, article_id)`
- `keyword_rules` — PK `(user_id, keyword)`
- `exclusion_rules` — PK `(user_id, id)`
- `dismissed_articles` — PK `(user_id, article_id)`
- `settings` — PK `(user_id, key)`

### 1.3 Shared Global Article Cache Tables (unchanged)
- `article_keywords`, `article_meta`, `article_reader_cache` remain shared across all users.

### 1.4 Per-User Maintenance
- Prunes expired rows from `sessions` (`expires_at <= nowMs`).
- Compacts aged `interaction_events` per `(user_id, UTC day, sign, normalized keyword)` with bucket ID `cmp_${userId}_${dayKey}_${sign}_${norm}`.
- Enforces `maxReadArticles` and `maxDismissedArticles` caps independently per user using `ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY ... DESC)`.

---

## 2. Automatic Legacy Single-User → `madgf` Migration

When `SqliteNewsRepository` opens an existing v1 database (`interaction_events` exists without a `user_id` column):
1. For disk-backed DBs, checkpoints WAL (`PRAGMA wal_checkpoint(TRUNCATE)`) and writes a backup copy to `<dbPath>.pre-multiuser-<timestamp>.bak`.
2. Disables foreign keys (`PRAGMA foreign_keys = OFF`) before starting `BEGIN IMMEDIATE`.
3. Creates `users`, `oauth_accounts`, `sessions` and seeds the initial admin user:
   - `username`: `madgf` (override via `ZNEWS_MIGRATION_USERNAME`)
   - `email`: `zebra0303@gmail.com` (override via `ZNEWS_MIGRATION_EMAIL`)
   - `password`: `1234` (hashed via `scrypt`, override via `ZNEWS_MIGRATION_PASSWORD`)
   - `role`: `'admin'`, `must_change_password`: `1`
4. Copies all rows from each existing personalization table into its `<table_v2>` counterpart tagged with `seedUserId`, drops the legacy table, renames `<table_v2>`, and creates composite indexes.
5. Sets `PRAGMA user_version = 2`, commits, re-enables `PRAGMA foreign_keys = ON`, and verifies `PRAGMA foreign_key_check`.
6. Subsequent openings see the `user_id` column and perform zero backups or re-seeding.

---

## 3. Password Hashing & 7-Day Sliding DB Sessions

- **Password hashing** (`src/server/password.ts`):
  - Format: `scrypt$16384$8$1$<saltHex>$<derivedHex>` (random 16-byte salt, 64-byte key).
  - Constant-time comparison via `crypto.timingSafeEqual`.
  - Dummy `scrypt` verification when a user is missing or has no password to reduce timing-based account enumeration.
- **Sessions** (`src/server/auth.ts`):
  - Cookie: `znews_session` (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, `Path=/`, `Max-Age=604800`).
  - Token: 32 random bytes encoded as `base64url`; only SHA-256 hash is stored in SQLite.
  - TTL: **7 days (`604_800` seconds)**.
  - Sliding refresh: when authenticated activity occurs `>= 10 minutes` after `last_active_at`, both DB `expires_at` / `last_active_at` and the cookie `Max-Age` are extended by +7 days.
  - Inactivity timeout: after 7 days with no activity, the session expires automatically in both DB and cookie.
- **Rate limiting**: uses `@zebra/core/server` `createMemoryRateLimiter` (10 login failures / 15 min, 10 signups / 15 min per client IP respecting `TRUST_PROXY=true`).

---

## 4. Google OAuth 2.0 (Authorization Code + PKCE)

- Env vars: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_BASE_URL` (optional override for callback origin).
- `GET /api/auth/google/start`: generates random `state` + PKCE `code_verifier`/`code_challenge`, signs `{ state, codeVerifier, returnTo, exp }` (10-min TTL) into `HttpOnly` cookie `znews_google_oauth` scoped to `/api/auth/google`, and redirects to Google OAuth consent URL (`scope=openid email profile`, `code_challenge_method=S256`).
- `GET /api/auth/google/callback`: clears state cookie, validates state/expiry, exchanges authorization code + `code_verifier` at `https://oauth2.googleapis.com/token`, fetches `https://openidconnect.googleapis.com/v1/userinfo`, verifies `email_verified === true`.
- Resolution order:
  1. Existing `(provider='google', provider_account_id=sub)` link → sign in linked user.
  2. Existing user matching verified `email` → link `oauth_accounts` row and sign in.
  3. New user → atomically generate unique username (`deriveUsernameBaseFromEmail(email)` with `_2`, `_3`, ... suffix on collision), insert user (`password_hash = null`) + `oauth_accounts` row, and sign in.

---

## 5. Route Protection & Client Isolation

- **`src/proxy.ts`** (Next.js 16 convention, no `runtime` export, no SQLite): optimistic redirect to `/login` when `znews_session` cookie is missing on `/`, `/admin`, `/admin/*`.
- **SSR pages**: `page.tsx`, `admin/page.tsx`, and `layout.tsx` verify the DB session via `getAuthenticatedSessionFromCookie()`; unauthenticated access to `/` or `/admin` redirects to `/login`.
- **API routes**: all non-auth API routes (`/api/state`, `/api/feeds/default`, `/api/feeds/search`, `/api/articles/enrich`, `/api/articles/reader`, `/api/keywords/extract`) enforce `requireAuthenticatedRequest(request)` returning `401` on missing/invalid/expired sessions and apply sliding session refresh on success. `/api/state` always uses `getServerRepository().forUser(auth.user.id)`.
- **Offline cache**: IndexedDB offline cache is partitioned per user (`znews-offline-cache-${userId}`). Automatic legacy IndexedDB → server snapshot upload is removed.
- **Service Worker (`public/sw.js`, `znews-v4`)**: excludes `/api/state`, `/api/auth/*`, `/login`, `/signup`, `/admin`, and `'/'` precache; supports `CLEAR_USER_CACHES` message on logout.
- **Client logout / 401 expiry**: clears user offline cache, notifies SW to clear page/API caches, resets in-memory store state, and redirects to `/login` (`?expired=1` on 401).

---

## 6. Auth & Account Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/signup` | Register with `username`, `email`, `password`; auto-issues 7-day session |
| `POST` | `/api/auth/login` | Sign in with `identifier` (username or email) + `password` |
| `POST` | `/api/auth/logout` | Revoke DB session and clear cookie |
| `GET` | `/api/auth/session` | Return `{ authenticated, user, googleAuthEnabled }` + sliding refresh |
| `POST` | `/api/auth/password` | Change password (or set initial password for Google-only accounts), clear `must_change_password`, revoke other sessions |
| `GET` | `/api/auth/google/start` | Begin Google OAuth 2.0 PKCE flow |
| `GET` | `/api/auth/google/callback` | Complete Google OAuth, link or create user, issue 7-day session |
