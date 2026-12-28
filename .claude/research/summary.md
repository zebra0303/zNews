# zNews — Project Architecture & Technical Summary

**Date:** 2026-12-28
**Scope:** Full overview of the zNews web application, server routes, persistence, PWA offline reader, and `@zebra/core` integration.

> **2026-12-28 `@zebra/core` & Pretendard Integration Update:**
>
> - Adopted **`@zebra/core@0.3.1`** (`github:zebra0303/zCore#v0.3.1`) alongside `BigStone`, `zGo`, and `zlog`:
>   - **Shared (`@zebra/core`)**: `cn`, `generateId` (UUID v7), `ApiError`, `extractResponseError`, `getErrorMessage`.
>   - **Client (`@zebra/core/client`)**: `ErrorBoundary`, `ToastContainer` + `createToastStore`, `Skeleton`, `ConfirmModal`, Tailwind v4 `@source` scanning & semantic theme tokens synced with all 6 color themes and light/dark/system modes.
>   - **Server (`@zebra/core/server`)**: DNS-pinned `safeFetch` & RFC 6890 / 128-bit IPv6 `isPrivateOrReservedIp` in `safe-html-fetch.ts`; `TRUST_PROXY`-aware `extractClientIp` & bounded `createMemoryRateLimiter` in `auth.ts`.
> - Self-hosted **Pretendard Variable** (`pretendard@1.3.9`) via Next.js 16 `next/font/local` (`--font-pretendard` + Tailwind v4 `@theme inline --font-sans`), automatically cached in `/_next/static/` by `public/sw.js` (`znews-v3`) for offline PWA and Android WebView readability.

---

## 1. Project Overview

**zNews** is a local-first personalized tech, science, and mathematics news reader built with **Next.js 16 (App Router)**, **React 19**, **Tailwind CSS v4**, **Zustand 5**, and **Node.js built-in SQLite (`node:sqlite`)**, accompanied by a companion Android WebView app (`mobile/`).

- **Repository:** `/Users/larry/Git/zebra/zNews`
- **Production Service:** `~/Sites/zNews` (PM2 process `zNews`, port `3344`)
- **Package Manager:** `pnpm` (`pnpm-lock.yaml`, Node `v24.16.0`)
- **Shared Library:** `@zebra/core@0.3.1` (`@zebra/core`, `@zebra/core/client`, `@zebra/core/server`)

---

## 2. Directory Structure

```
zNews/
├── src/
│   ├── app/              # Next.js 16 App Router (layout.tsx, globals.css, page.tsx, admin/page.tsx, api/*)
│   ├── components/       # Editorial Briefing UI, modals, admin sections, @zebra/core client wrappers
│   ├── domain/           # Keyword extraction, boolean query expressions, time-decay scoring, theme, URL utils
│   ├── hooks/            # useNativeDialog, useOnlineStatus / PWA install prompt
│   ├── repositories/     # HttpNewsRepository (ApiError), IndexedDB & offline cache, memory repo
│   ├── server/           # node:sqlite repo, HMAC auth + rate limiting, SSRF-safe HTML fetcher, OG enricher, reader, RSS/API sources
│   └── store/            # Zustand news store, feed selectors, offline actions, @zebra/core toast store
├── public/               # PWA icons and service worker (sw.js — znews-v3)
├── mobile/               # Companion Android Jetpack Compose + WebView app
└── data/                 # SQLite database (znews.db, WAL mode)
```

---

## 3. Typography & Theme System

- **Font**: `PretendardVariable.woff2` (`pretendard@1.3.9`) loaded via `next/font/local` in `src/app/layout.tsx` (`weight: '45 920'`, `display: 'swap'`, CSS variable `--font-pretendard`), bound to Tailwind v4 `--font-sans` in `src/app/globals.css`.
- **Offline & WebView Availability**: Next.js emits the font asset under `/_next/static/media/`, which `public/sw.js` caches in `STATIC_CACHE` on first visit, ensuring consistent Pretendard rendering in offline reader mode and Android WebView without external CDN requests.
- **Color Themes & Modes**: 6 palettes (`indigo`, `ocean`, `emerald`, `amber`, `rose`, `slate`) and 3 modes (`system`, `light`, `dark`) stored in SQLite settings, reflected on `<html>` attributes (`data-color-theme`, `data-theme-mode`) and mapped to `@zebra/core` semantic CSS tokens.

---

## 4. Security & Long-Term Operability

- **SSRF Protection (`src/server/safe-html-fetch.ts`)**: Uses `@zebra/core/server` `isPrivateOrReservedIp` and DNS-pinned `safeFetch` in production for OpenGraph enrichment and offline article reader extraction, preventing private network access and DNS rebinding.
- **Admin Auth & Rate Limiting (`src/server/auth.ts`)**: Optional `ADMIN_PASSWORD` enables 30-day sliding HttpOnly HMAC-SHA256 sessions; login failures are throttled via `@zebra/core/server` `createMemoryRateLimiter` keyed by `TRUST_PROXY`-guarded `extractClientIp`.
- **SQLite Long-Term Retention (`src/server/sqlite-repository.ts`)**: WAL mode, bounded caches (`article_meta`, `article_reader`, `read_articles`, `dismissed_articles`), and automatic periodic compaction/pruning for multi-year single-node operation.
