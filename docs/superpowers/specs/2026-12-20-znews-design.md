# zNews — Personal Bilingual Tech/Science/Math News App Design Spec

- **Date**: 2026-12-20
- **Status**: Draft for User Review
- **Tech Stack**: Next.js (App Router), TypeScript, Tailwind CSS, Zustand, IndexedDB (via Repository Pattern), `fast-xml-parser`, Vitest

---

## 1. Overview & Goals

**zNews** is a personal bilingual (Korean / English) news web application focused on **Technology, Science, and Mathematics**.

Core objectives:
1. **Zero-API-key free data sources**: Aggregate default Tech/Science/Math feeds (Hacker News Official API, arXiv API, Quanta Magazine RSS) and dynamically fetch fresh Korean/English news via Google News RSS.
2. **Real-time keyword extraction**: Extract clean Korean/English keywords (including alphanumeric compounds like `아이폰18`, `GPT-5`) whenever a user reads, likes, or bookmarks an article.
3. **Time-Decay keyword scoring**: Apply exponential half-life decay to interaction events so recent interests naturally outrank old habits.
4. **Active dynamic fetching (not just re-ranking)**: When top-scoring keywords emerge, actively issue Google News RSS queries for those keywords and blend the newly fetched articles toward the top of the feed.
5. **Client-first MVP with DB-ready boundary**: Store interaction history, bookmarks, keyword rules, and settings in IndexedDB behind an async `NewsRepository` interface so a future database/backend can be swapped in without modifying domain, store, or UI code.

---

## 2. Architecture & Module Structure

The codebase enforces strict separation between pure domain logic, storage repositories, server-only feed adapters, client state, and UI components.

```text
src/
├── domain/                        # Pure TypeScript (no React, Next.js, or DOM APIs)
│   ├── types.ts                   # Core entities and enums
│   ├── keywords/
│   │   ├── stopwords.ts           # Curated KR/EN stopword lists & news boilerplate
│   │   ├── normalizer.ts          # Canonical key normalization & display casing
│   │   └── extractor.ts           # Bilingual keyword extractor
│   └── scoring/
│       ├── time-decay.ts          # Half-life decay calculation & keyword ranking
│       └── feed-ranker.ts         # Deduplication, scoring, diversity cap, blending
├── repositories/                  # Storage abstraction (DB swap boundary)
│   ├── types.ts                   # Async NewsRepository interface
│   ├── indexeddb-repository.ts    # Primary browser persistence (IndexedDB)
│   ├── memory-repository.ts       # Unit-test & SSR/restricted-browser fallback
│   └── index.ts                   # Factory resolving IndexedDB with Memory fallback
├── server/                        # Server-only external fetch & XML parsing
│   ├── ttl-cache.ts               # Bounded in-memory TTL cache
│   ├── xml-parser.ts              # Shared fast-xml-parser config & text sanitizers
│   └── sources/
│       ├── hacker-news.ts         # Hacker News Official Firebase API adapter
│       ├── arxiv.ts               # arXiv Atom API adapter (math.* & cs.AI)
│       ├── quanta.ts              # Quanta Magazine RSS adapter
│       └── google-news.ts         # Google News RSS search adapter (ko & en)
├── app/
│   ├── layout.tsx
│   ├── page.tsx
│   ├── globals.css
│   └── api/feeds/
│       ├── default/route.ts       # GET /api/feeds/default
│       └── search/route.ts        # GET /api/feeds/search?q=...&lang=ko|en
├── store/
│   └── use-news-store.ts          # Zustand store coordinating repository, feeds & ranking
└── components/
    ├── header-bar.tsx             # App branding, filters, refresh & dynamic status
    ├── feed-list.tsx              # Ranked article stream, loading & empty/error states
    ├── article-card.tsx           # Card UI, click tracking, like/bookmark, keyword chips
    ├── interest-panel.tsx         # Top keyword scores, manual add, pin/mute, half-life slider
    └── mobile-interest-drawer.tsx # Responsive sheet wrapper for InterestPanel
```

### Key Architectural Boundaries
- **`src/domain/`** has zero framework or browser dependencies. Every algorithm is deterministic and takes `nowMs: number` explicitly as a parameter for reproducible testing.
- **`src/repositories/`** exposes only asynchronous `Promise`-based methods, mirroring real network/DB storage semantics.
- **`src/server/sources/`** is imported exclusively by Next.js Route Handlers (`src/app/api/**`), preventing CORS issues and keeping external scraping/parsing off the browser main thread.
- **`src/store/use-news-store.ts`** owns client orchestration: hydrating from `NewsRepository`, fetching `/api/feeds/default`, computing active keywords, incrementally fetching `/api/feeds/search` for top keywords, and computing ranked articles whenever events, rules, or `halfLifeDays` change.

---

## 3. Domain Data Models & Repository Pattern

### 3.1 Core Types (`src/domain/types.ts`)

```ts
export type ArticleLanguage = 'ko' | 'en';
export type ArticleCategory = 'tech' | 'science' | 'math' | 'personalized';
export type ArticleSource =
  | 'hn'
  | 'arxiv'
  | 'quanta'
  | 'google-news-ko'
  | 'google-news-en';

export interface Article {
  id: string;                  // Deterministic hash of canonicalized URL
  title: string;               // Plain text, publisher suffix stripped for Google News
  summary: string;             // Plain text snippet (HTML stripped, whitespace normalized)
  url: string;                 // Validated http/https URL
  source: ArticleSource;
  sourceLabel: string;         // e.g., "Hacker News", "arXiv (cs.AI)", "Quanta Magazine", "전자신문"
  category: ArticleCategory;
  language: ArticleLanguage;
  publishedAt: string;         // ISO-8601 timestamp
  keywords: string[];          // Extracted display-cased keywords (up to 6)
  originKeyword?: string;      // Present when fetched via dynamic keyword search
}

export type InteractionType = 'click' | 'bookmark' | 'like' | 'manual_boost';

export interface InteractionEvent {
  id: string;
  articleId: string;           // For 'manual_boost', synthetic key `manual:<normalizedKeyword>`
  keywords: string[];          // Display-cased keywords associated with this interaction
  weight: number;              // click=1.0, bookmark=2.5, like=2.5, manual_boost=3.0
  type: InteractionType;
  timestamp: number;           // Epoch milliseconds
}

export type KeywordRuleStatus = 'pinned' | 'muted';

export interface KeywordRule {
  keyword: string;             // Canonical normalized key (e.g., "gpt-5", "아이폰18")
  displayLabel: string;        // Preferred UI/query label (e.g., "GPT-5", "아이폰18")
  status: KeywordRuleStatus;
  updatedAt: number;
}

export interface BookmarkedArticle {
  articleId: string;           // Matches article.id (IndexedDB keyPath)
  article: Article;            // Full snapshot so saved articles survive feed rotation
  bookmarkedAt: number;
}

export interface UserSettings {
  halfLifeDays: number;        // Default: 21, clamped to [7, 35]
  maxDynamicKeywords: number;  // Default: 5, clamped to [1, 8]
}

export interface KeywordScore {
  keyword: string;             // Canonical normalized key
  displayLabel: string;        // Display/query label
  score: number;               // Decayed score (after pin floor if pinned)
  rawEventCount: number;
  lastInteractedAt: number;
  status?: KeywordRuleStatus;
}

export interface RankedArticle extends Article {
  matchedKeywords: string[];   // Display labels of user interest keywords matched
  interestScore: number;
  freshnessScore: number;
  finalScore: number;
}
```

### 3.2 `NewsRepository` Interface (`src/repositories/types.ts`)

```ts
export interface NewsRepository {
  getEvents(): Promise<InteractionEvent[]>;
  addEvent(event: InteractionEvent): Promise<void>;
  removeEventsByArticleAndType(articleId: string, type: InteractionType): Promise<void>;
  clearEvents(): Promise<void>;

  getBookmarks(): Promise<BookmarkedArticle[]>;
  saveBookmark(bookmark: BookmarkedArticle): Promise<void>;
  removeBookmark(articleId: string): Promise<void>;

  getKeywordRules(): Promise<KeywordRule[]>;
  upsertKeywordRule(rule: KeywordRule): Promise<void>;
  deleteKeywordRule(keyword: string): Promise<void>;

  getSettings(): Promise<UserSettings>;
  saveSettings(settings: UserSettings): Promise<void>;
}
```

### 3.3 IndexedDB Implementation (`src/repositories/indexeddb-repository.ts`)
- Database name: `znews-db`, version: `1`.
- Object stores:
  - `events` (`keyPath: 'id'`, index on `timestamp`, lookup on `articleId` + `type`)
  - `bookmarks` (`keyPath: 'articleId'`, index on `bookmarkedAt`)
  - `rules` (`keyPath: 'keyword'`)
  - `settings` (`keyPath: 'key'`, single record `key = 'user-settings'`)
- **Graceful fallback**: `createDefaultRepository()` checks `typeof indexedDB !== 'undefined'` and verifies DB open; if unavailable (e.g., restricted browser privacy mode or SSR), falls back transparently to `MemoryRepository` without crashing the app.
- **Interaction semantics**:
  - `click` events deduplicate per `articleId` within a 60-second window (prevents accidental double-click inflation while preserving genuine repeat reads later).
  - `like` and `bookmark` are boolean toggles per `articleId`: toggling off calls `removeEventsByArticleAndType(articleId, 'like' | 'bookmark')` (and `removeBookmark` for bookmarks).
  - `clearEvents()` resets scoring/interaction history while **preserving saved bookmarks**, avoiding accidental loss of the user's reading list.

---

## 4. Bilingual Keyword Extraction Pipeline (`src/domain/keywords/`)

Input: `{ title: string; summary?: string }` → Output: up to **6** ranked, deduplicated display-cased keywords.

### Step-by-Step Algorithm
1. **Sanitization & Publisher Stripping**:
   - Strip residual HTML tags, decode HTML entities (`&amp;`, `&quot;`, `&#39;`, etc.), remove URLs.
   - For Google News titles formatted as `"Headline text - Publisher Name"`, strip the trailing `" - <publisher>"` segment before extraction (publisher name is preserved separately in `Article.sourceLabel`).
2. **Compound & Proper-Noun Token Extraction (Priority Pass)**:
   - **Korean + Number compounds**: Match patterns like `아이폰18`, `갤럭시S26`, and merge adjacent Korean noun + short number tokens separated by a single space (`"아이폰 18"` → `"아이폰18"`, `"갤럭시 S26"` → `"갤럭시S26"`).
   - **English + Version/Symbol compounds**: Preserve `GPT-5`, `GPT-4o`, `Llama-3.3`, `Claude 3.7`, `RTX 5090`, `C++`, `C#`, `Node.js`, `Next.js`, `Web3`, `arXiv`.
   - **English Technical Bigrams**: Capture adjacent TitleCase proper-noun pairs (e.g., `Quantum Computing`, `DeepSeek R1`, `Apple Intelligence`, `Riemann Hypothesis`) and curated domain bigrams (`machine learning`, `neural network`, `number theory`, `prime number`, `quantum gravity`, `large language`).
3. **Single-Token Normalization & Filtering**:
   - **Korean tokens**:
     - Strip trailing particles/endings (longest suffix match first: `에서는`, `으로는`, `이라는`, `까지도`, `에서`, `으로`, `부터`, `까지`, `에게`, `한테`, `처럼`, `보다`, `마저`, `조차`, `이다`, `했다`, `하는`, `되는`, `은`, `는`, `이`, `가`, `을`, `를`, `의`, `에`, `로`, `와`, `과`, `도`, `만`).
     - Safety guard: never strip a suffix if the remaining Korean stem would become shorter than 2 characters.
     - Exclude standalone pure digits (`2026`, `18`), 1-character Korean tokens, and curated Korean stopwords & news boilerplate (`기자`, `속보`, `단독`, `오늘`, `이번`, `관련`, `통해`, `위해`, `대한`, `것으로`, `밝혔다`, `전망`, `발표`, `공개`, `출시`, `최근`, `국내`, `해외`, `업계`, `시장` etc.).
   - **English tokens**:
     - Strip trailing possessive `'s` / `’s`.
     - Exclude tokens shorter than 2 characters, pure digits, and English stopwords + aggregator boilerplate (`the`, `and`, `for`, `with`, `from`, `that`, `this`, `new`, `says`, `study`, `report`, `show`, `hn`, `ask`, `pdf`, `using`, `via`, `how`, `why`, `what` etc.).
4. **Canonical Key & Weighting**:
   - Canonical key (`normalizeKeyword`): trim, collapse whitespace, lowercase ASCII characters, remove spaces inside Korean+number compounds (`아이폰 18` → `아이폰18`).
   - Weight each occurrence: **title = 2.0**, **summary = 1.0** (compound/bigram matches receive a `+0.5` specificity bonus over generic unigrams).
   - Suppress redundant unigrams already covered by an extracted compound/bigram when both appear only once (e.g., prefer `Quantum Computing` over separate `Quantum` + `Computing` when they co-occur identically).
   - Sort descending by total weight and return the top **6** unique keywords.

---

## 5. Time-Decay Scoring Algorithm (`src/domain/scoring/time-decay.ts`)

### 5.1 Formula
For each canonical keyword $k$ at current time $t_{\text{now}}$ (ms) with half-life $H$ (days):

$$\Delta t_i = \max\!\left(0,\; \frac{t_{\text{now}} - t_i}{86{,}400{,}000}\right)$$

$$\text{Score}_{\text{raw}}(k) = \sum_{i \in E(k)} w_i \cdot 0.5^{\frac{\Delta t_i}{H}}$$

### 5.2 Weights & Rules
| Event Type | Weight ($w_i$) | Notes |
| --- | ---: | --- |
| `click` | `1.0` | Opening an article link |
| `bookmark` | `2.5` | Saving an article to bookmarks (reversible on unbookmark) |
| `like` | `2.5` | Liking an article (reversible on unlike) |
| `manual_boost` | `3.0` | User manually adding a keyword in Interest Panel |

- **Half-life ($H$)**: Default `21` days, user-configurable from `7` to `35` days.
- **Verification Invariant (Mathematically Guaranteed)**:
  - Requirement: A keyword read 1,000 times 365 days ago (`아이폰17`, $w_i = 1.0$) MUST score strictly lower than a keyword read once right now (`아이폰18`, $\Delta t = 0$, $w_i = 1.0$).
  - Proof across the full configurable range:
    - At $H = 21$: $1000 \times 0.5^{365/21} \approx 0.00585 < 1.0$
    - At $H = 30$: $1000 \times 0.5^{365/30} \approx 0.21754 < 1.0$
    - At $H = 35$ (maximum allowed): $1000 \times 0.5^{365/35} \approx 0.72592 < 1.0$
    - (Threshold where equality occurs is $H = 365 / \log_2(1000) \approx 36.625$ days, so clamping $H \in [7, 35]$ strictly enforces the invariant under every valid configuration.)
- **Keyword Rules**:
  - `muted`: Keyword is completely excluded from active scores, dynamic search queries, and article matching.
  - `pinned`: Applies a minimum score floor `score = Math.max(rawScore, 2.0)` so pinned topics remain eligible for dynamic fetching even after decay.
- **Active Threshold**: Keywords with `score < 0.05` (and not `pinned`) are omitted from active display and dynamic queries, while raw events remain intact in IndexedDB.

---

## 6. Dynamic Keyword Search & Feed Ranking (`src/domain/scoring/feed-ranker.ts`)

### 6.1 Dynamic Query Selection & Language Routing
1. Select up to `settings.maxDynamicKeywords` (default `5`) active non-muted keywords sorted by `score` descending with `score >= 0.5`.
2. Route each selected keyword to Google News RSS language(s):
   - Contains Hangul (`/[가-힣]/`) → query `lang=ko` (`hl=ko&gl=KR&ceid=KR:ko`).
   - Non-Hangul (English/alphanumeric, e.g., `GPT-5`, `Riemann`):
     - When language filter is `'all'` or `'en'` → query `lang=en` (`hl=en-US&gl=US&ceid=US:en`).
     - When language filter is `'ko'` → query `lang=ko` so Korean coverage of English tech terms (`GPT-5`, `OpenAI`) appears in Korean-only mode.
3. **Incremental Triggering**:
   - Store tracks a client cache map `dynamicArticlesByQueryKey` (`"${lang}:${normalizedKeyword}" -> { articles, fetchedAt }`) with a 5-minute TTL.
   - Whenever an interaction (click, like, bookmark, manual keyword add) causes a new keyword to enter the Top-N set (or when switching language filter to `'ko'` needs a `ko` fetch for an English keyword), **only the missing/stale query keys** are fetched via `GET /api/feeds/search` and merged into the feed without reloading default feeds.

### 6.2 Deduplication, Scoring & Diversity Cap
1. **Deduplication**:
   - Canonicalize URLs (strip `utm_*`, `ref`, trailing slashes) and generate deterministic `id`.
   - Also deduplicate identical normalized titles (`lowercase`, stripped punctuation). When merging duplicates (e.g., same article returned by both Hacker News and Google News), prefer richer metadata (`summary`, `category`) and merge `keywords` + `originKeyword`.
2. **Per-Article Score**:
   - Match article's `keywords` (plus `originKeyword`, if present) against the user's active `KeywordScore` map (excluding `muted` keywords).
   - Take the top 3 matched keyword scores to prevent keyword-stuffing inflation:
     $$\text{interestScore} = \sum_{j=1}^{\min(3, m)} \text{Score}(k_j)$$
   - Freshness decay (36-hour half-life):
     $$\text{freshnessScore} = 0.5^{\frac{\max(0, \text{ageHours})}{36}}$$
   - Dynamic origin bonus: `0.5` if `originKeyword` is currently in the active Top-N set, else `0`.
   - Combined score:
     $$\text{finalScore} = (\text{interestScore} \times 3.0) + (\text{freshnessScore} \times 1.0) + \text{dynamicBonus}$$
3. **Cold Start & Diversity Blending**:
   - When `interestScore === 0` for all articles (fresh user), interleave default sources (`hn`, `arxiv`, `quanta`, and Korean Tech/Science Google News RSS) by freshness so both Korean and English articles appear naturally from the first visit and no single source dominates the first screen.
   - When personalized articles are active, sort by `finalScore` descending and apply a **diversity cap** in the top 10 slots: at most **4** articles sharing the same `originKeyword` appear in positions 1–10; overflow articles from that keyword are placed cleanly below position 10 in score order.

---

## 7. Server Data Sources, Proxies & Security (`src/server/` & `src/app/api/`)

### 7.1 Endpoints
1. **`GET /api/feeds/default`**
   - Query params: optional `refresh=1` to bypass server TTL cache.
   - Runs Hacker News, arXiv, Quanta, and Google News Korea Tech/Science default adapters concurrently via `Promise.allSettled` (ensuring a true bilingual cold start even before the user clicks any article).
   - Response JSON:
     ```ts
     {
       articles: Article[];
       sourceStatuses: {
         hn: { ok: boolean; count: number; error?: string };
         arxiv: { ok: boolean; count: number; error?: string };
         quanta: { ok: boolean; count: number; error?: string };
         googleNewsKo: { ok: boolean; count: number; error?: string };
       };
       fetchedAt: string;
     }
     ```
2. **`GET /api/feeds/search?q=<keyword>&lang=<ko|en>`**
   - Validates `q` (trimmed length `1..80`) and `lang` (`'ko' | 'en'`); returns `400` on invalid input.
   - Fetches Google News RSS search, parses up to 10 latest articles, tags `category: 'personalized'` and `originKeyword: q`.
   - Response JSON:
     ```ts
     {
       query: string;
       lang: 'ko' | 'en';
       articles: Article[];
       fetchedAt: string;
     }
     ```

### 7.2 Source Adapters
| Source | Upstream Endpoint | Parsing & Mapping | Server TTL |
| --- | --- | --- | --- |
| Hacker News | `https://hacker-news.firebaseio.com/v0/topstories.json` + `/item/{id}.json` (top 25 in parallel) | JSON; filter `type === 'story'` with valid URL (or fallback to `news.ycombinator.com/item?id=`); `category: 'tech'`, `language: 'en'`; summary includes points/comments/domain. | 10 min |
| arXiv | `https://export.arxiv.org/api/query?search_query=cat:math.*+OR+cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=20` | Atom XML (`fast-xml-parser`); `category: 'math'` if primary category starts with `math.` else `'science'`; `language: 'en'`; collapse newlines in abstract. | 10 min |
| Quanta Magazine | `https://www.quantamagazine.org/feed/` | RSS 2.0 XML; classify `'math'` vs `'science'` from `<category>` tags; `language: 'en'`; strip HTML from `<description>`. | 10 min |
| Google News KR Default (Tech/Science) | `https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko` (with fallback to `search?q=테크+OR+과학+OR+인공지능`) | RSS 2.0 XML; split `" - Publisher"` into `sourceLabel`; `source: 'google-news-ko'`, `category: 'tech'`, `language: 'ko'`, no `originKeyword` (provides bilingual cold-start Korean news). | 10 min |
| Google News RSS (Dynamic Search) | `https://news.google.com/rss/search?q={q}&hl=ko&gl=KR&ceid=KR:ko` (ko)<br>`https://news.google.com/rss/search?q={q}&hl=en-US&gl=US&ceid=US:en` (en) | RSS 2.0 XML; split `" - Publisher"` into `sourceLabel`; strip HTML links from description (fallback to concise publisher/topic note if description duplicates title); `category: 'personalized'`, `originKeyword: q`. | 5 min |

### 7.3 Resilience & Security
- **Timeout**: Every upstream `fetch` uses `AbortSignal.timeout(7000)` and an explicit `User-Agent` header (`zNews/1.0`).
- **Bounded TTL Cache**: In-memory Map with max 200 entries (FIFO/oldest eviction) so repeated dynamic keyword searches never spam Google News or leak memory.
- **Partial Failure Isolation**: Failure of one default source never breaks `/api/feeds/default`; failed source is reported in `sourceStatuses` so the UI displays a subtle retry banner.
- **XSS & URL Safety**:
  - All RSS/Atom strings are converted to plain text; React renders text nodes only (`dangerouslySetInnerHTML` is forbidden).
  - External article links are strictly validated to `http:` or `https:` via `new URL(url)` before rendering; invalid URLs are discarded at the adapter layer.

---

## 8. Frontend State & UI Specification

### 8.1 Zustand Store (`src/store/use-news-store.ts`)
- Holds:
  - Hydrated persistence state: `events`, `bookmarks`, `rules`, `settings`, `isHydrated`
  - Feed state: `defaultArticles`, `dynamicArticlesByKey`, `sourceStatuses`, `isLoadingDefault`, `activeDynamicQueries` (in-flight keyword badges)
  - UI filters:
    - `selectedCategory`: `'all' | 'personalized' | 'tech' | 'science-math' | 'bookmarks'`
      - `'all'`: all deduplicated default + dynamic articles
      - `'personalized'`: articles with `originKeyword` or `matchedKeywords.length > 0` (empty state guides the user to click an article or add a keyword)
      - `'tech'`: `category === 'tech'`
      - `'science-math'`: `category === 'science' || category === 'math'`
      - `'bookmarks'`: saved `BookmarkedArticle` snapshots sorted by `bookmarkedAt` desc
    - `selectedLanguage`: `'all' | 'ko' | 'en'`
    - `activeKeywordFilter`: optional single-keyword filter when user clicks a keyword chip
- Key actions:
  - `hydrate()` — loads `events`, `bookmarks`, `rules`, `settings` from `NewsRepository`, then triggers `loadDefaultFeeds()` and `syncDynamicFeeds()`.
  - `recordArticleClick(article)` — persists `click (1.0)` event (with 60s same-article dedup), recomputes keyword scores synchronously, and calls `syncDynamicFeeds()` to fetch any newly promoted Top-N keyword.
  - `toggleLike(article)` / `toggleBookmark(article)` — adds/removes `2.5` weight event (and bookmark snapshot), recomputes scores, and triggers `syncDynamicFeeds()`.
  - `addManualKeyword(rawKeyword)` — normalizes keyword, removes `muted` rule if present, records `manual_boost (3.0)` event, and immediately triggers dynamic search for that keyword.
  - `togglePinKeyword(keyword, displayLabel)` / `muteKeyword(keyword, displayLabel)` / `unmuteKeyword(keyword)` — updates `KeywordRule`, recomputes scores & feed immediately, and refreshes dynamic queries if Top-N changed.
  - `setHalfLifeDays(days)` — clamps to `[7, 35]`, persists to `NewsRepository`, and immediately recalculates all keyword scores and article rankings in memory (zero network wait).
  - `resetHistory()` — clears interaction events via `repository.clearEvents()` (retaining bookmarks) and resets dynamic feed articles.

### 8.2 Layout & Components
- **Responsive Two-Column Editorial Layout**:
  - Desktop (`lg+`): Left/main scrollable news feed (`~68%`) + right sticky **Interest & Time-Decay Panel** (`~32%`, `340px–380px`).
  - Mobile/Tablet (`<lg`): Full-width news feed + header toggle button opening `InterestPanel` in a slide-over drawer.
  - Clean high-contrast light/dark theme support (respecting `prefers-color-scheme` with optional theme toggle in header), crisp typography for both Korean (`Pretendard` / system sans fallback) and English.
- **Header & Filter Bar (`header-bar.tsx`)**:
  - Category tabs: `전체` | `맞춤 추천` | `테크` | `과학·수학` | `북마크 (count)`
  - Language segmented control: `전체` | `한국어` | `English`
  - Refresh button & subtle live status pill while dynamic searches run (e.g., `"아이폰18 최신 기사 검색 중..."`).
- **Article Card (`article-card.tsx`)**:
  - Metadata row: source label, category badge, language badge (`KO` / `EN`), relative published time, and if personalized, an accent tag (`관심 키워드: 아이폰18`).
  - Clickable headline opening `article.url` in a new tab (`target="_blank" rel="noopener noreferrer"`) while firing `recordArticleClick(article)` immediately. Visited articles show a subtle "읽음" indicator.
  - 2–3 line clamped plain-text summary preview.
  - Keyword chips row (extracted keywords; matched interest keywords highlighted; clicking a chip filters the feed by that keyword).
  - Action row: Like button (`+2.5`), Bookmark button (`+2.5`, toggle).
- **Interest & Time-Decay Panel (`interest-panel.tsx`)**:
  - **Manual Keyword Input**: Quick form (`"관심 키워드 추가 (예: 아이폰18, GPT-5)"`) that boosts and fetches news immediately.
  - **Active Keyword Leaderboard**: Displays top keywords with normalized visual score bar, numeric decayed score (e.g., `3.42`), event count, and inline **Pin** / **Mute** icon buttons.
  - **Half-Life ($H$) Slider**: Range `7` to `35` days (default `21`) with live numeric readout and concise formula hint (`Score = Σ w · 0.5^(Δt / H)`).
  - **Muted Keywords Section**: Collapsible list of muted keywords with one-click restore.
  - **Reset History**: Button with inline confirmation to clear read/interest events while preserving bookmarks.

---

## 9. Verification & Testing Strategy

All core algorithms, parsers, storage contracts, and state flows are tested with **Vitest** (+ `fake-indexeddb` for IndexedDB tests).

1. **Time-Decay Scoring Unit Tests (`src/domain/scoring/time-decay.test.ts`)**:
   - **Mandatory verification scenario**: `아이폰17` read 1,000 times 365 days ago (`weight: 1.0`) vs `아이폰18` read 1 time at `now` (`weight: 1.0`) → asserts `score('아이폰18') > score('아이폰17')` at `H = 21`, `H = 30`, and `H = 35`.
   - Weight differentiation (`click 1.0` vs `bookmark/like 2.5` vs `manual_boost 3.0`).
   - `muted` exclusion and `pinned` minimum score floor (`2.0`).
   - Dynamic half-life recalculation from raw event logs without data loss.
2. **Bilingual Keyword Extractor Unit Tests (`src/domain/keywords/extractor.test.ts`)**:
   - Preserves `아이폰18`, merges `"아이폰 18"` → `아이폰18`, preserves `GPT-5`, `Llama-3.3`, `C++`, `Quantum Computing`.
   - Strips Korean particles (`아이폰18이`, `양자컴퓨터를`, `엔비디아에서`) without over-stripping short stems.
   - Strips Google News `" - 조선일보"` / `" - TechCrunch"` publisher suffixes.
   - Filters KR/EN stopwords and prioritizes title tokens (`2.0x`) over summary (`1.0x`).
3. **Feed Ranking & Blending Unit Tests (`src/domain/scoring/feed-ranker.test.ts`)**:
   - URL & title deduplication merging metadata cleanly.
   - Personalized articles outrank unmatched default articles when matching high-score keywords.
   - Diversity cap ensures at most 4 articles per `originKeyword` in the top 10 slots.
   - Cold-start interleaving across `hn`, `arxiv`, `quanta`, and `google-news-ko`.
4. **Repository Contract Tests (`src/repositories/repository.test.ts`)**:
   - Shared test suite executed against both `MemoryRepository` and `IndexedDBRepository` (via `fake-indexeddb`): event CRUD, `removeEventsByArticleAndType`, `clearEvents` preserving bookmarks, keyword rules, settings persistence.
5. **Source Parser & Adapter Unit Tests (`src/server/sources/sources.test.ts`)**:
   - Fixture-based parsing for Google News RSS (ko/en), arXiv Atom XML (`math.*` & `cs.AI`), Quanta RSS, and Hacker News JSON; verifies HTML stripping and rejects non-`http(s)` URLs.
6. **Store Dynamic Fetch Integration Test (`src/store/use-news-store.test.ts`)**:
   - Simulates clicking an article containing `"아이폰18"` → verifies `"아이폰18"` enters Top-N → verifies `fetch('/api/feeds/search?q=...&lang=ko')` is invoked automatically → verifies returned `"아이폰18"` articles appear near the top of the ranked feed.
7. **Final Gate Commands**:
   - `pnpm test` (all Vitest suites green)
   - `pnpm typecheck` (`tsc --noEmit`)
   - `pnpm build` (`next build` succeeds cleanly)


---

## 10. Spec Amendments (Onboarding, Admin Top-30 Management, Negative Exclusion Algorithm & Latest Packages)

### 10.1 Latest Stable Packages
- All npm dependencies (`next`, `react`, `react-dom`, `tailwindcss`, `@tailwindcss/postcss`, `zustand`, `fast-xml-parser`, `lucide-react`, `typescript`, `vitest`, `fake-indexeddb`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`, `@types/*`) MUST be installed at their latest stable versions (including Next.js 16+).

### 10.2 Initial 10-Keyword Onboarding Flow
- `UserSettings` includes `onboardingCompleted: boolean` (default `false`) and `maxDynamicKeywords: number` (default `10`, clamped `[1, 12]`).
- On first visit (`isHydrated && !settings.onboardingCompleted`), an onboarding modal/panel invites the user to enter up to **10 optional interest keywords** (0 to 10; users may submit fewer than 10 or skip immediately).
- Submitting keywords records a `manual_boost (3.0)` event for each valid keyword, sets `onboardingCompleted: true`, and triggers batched `GET /api/feeds/search` calls (concurrency limit: 4 simultaneous requests) so the feed immediately populates with keyword-focused news.
- Users can reopen onboarding from `/admin` or the Interest Panel at any time.

### 10.3 Admin Screen (`/admin`) — Top 30 Keyword & Filter Management
- Dedicated Next.js route `/admin` accessible from the main header (`관리자`).
- **Top 30 Keyword Table**: Lists up to 30 ranked keywords with decayed score, raw event count, last interaction timestamp, and pin status.
  - **Edit (수정)**: Inline editing to rename a keyword (migrating all stored `InteractionEvent.keywords`, `KeywordRule`, and `ExclusionRule.targetKeyword` references atomically via `NewsRepository.renameKeyword`), boost/adjust weight (`+1.0` / `-1.0` or custom boost), and toggle pin.
  - **Delete (삭제)**: Permanently removes the keyword from all stored `InteractionEvent` records and `KeywordRule` entries via `NewsRepository.deleteKeyword` (deleting events whose keyword array becomes empty).
- **Exclusion Filter Manager**: Create and remove both conditional rules (`targetKeyword` + `excludePhrase`, e.g., keyword `애플` + phrase `주가`) and global phrase rules (`excludePhrase` only, e.g., `광고`, `협찬`), manage muted keywords, clear dismissed articles, and adjust half-life ($H$).

### 10.4 Unwanted Article Exclusion & Negative Feedback Algorithm (`src/domain/scoring/article-filter.ts`)
- **Data Models**:
  - `ExclusionRule`: `{ id: string; targetKeyword?: string; targetDisplayLabel?: string; excludePhrase: string; createdAt: number }`
  - `InteractionType` adds `'dislike'` with weight `-1.5` (subject to the same exponential half-life decay formula).
  - `dismissedArticleIds: string[]` stored in `NewsRepository`.
- **Exclusion Evaluation Order** (`evaluateArticleExclusion`):
  1. **Dismissed Article**: If `dismissedArticleIds` contains `article.id` → exclude (`reason: 'dismissed'`).
  2. **Global Phrase Rule** (`!rule.targetKeyword`): If normalized `title + " " + summary` includes normalized `rule.excludePhrase` → exclude (`reason: 'global_phrase'`).
  3. **Conditional Keyword+Phrase Rule** (`rule.targetKeyword` present): If article relates to `rule.targetKeyword` (matches `originKeyword`, any extracted `keywords`, or appears in normalized `title + " " + summary`) AND normalized `title + " " + summary` includes normalized `rule.excludePhrase` → exclude (`reason: 'keyword_phrase'`).
  4. **Negative-Interest Suppression**: `calculateKeywordAffinities` preserves decayed negative keyword totals alongside positive scores. If an article's net affinity across matched keywords is strictly below `-0.75` (and it has no pinned keyword match) → exclude (`reason: 'negative_interest'`).
- **Feed Quick Actions**: Every `ArticleCard` provides a **"관심 없음"** action (hides article + records `dislike: -1.5` event + offers one-click "이 키워드에서 특정 문구 제외" shortcut).
