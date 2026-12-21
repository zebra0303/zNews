import { create } from 'zustand';
import { extractKeywords } from '@/domain/keywords/extractor';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import {
  readHeaderPreferencesCookie,
  writeLanguageCookie,
  writeSortOrderCookie,
} from '@/domain/preferences-cookie';
import {
  applyThemeToDocument,
  type ColorThemeId,
  isValidColorTheme,
  isValidThemeMode,
  type ThemeMode,
} from '@/domain/theme';
import { rankAndBlendArticles } from '@/domain/scoring/feed-ranker';
import {
  EVENT_WEIGHTS,
  calculateKeywordAffinities,
  clampHalfLifeDays,
  selectDynamicQuerySpecs,
} from '@/domain/scoring/time-decay';
import type {
  Article,
  BookmarkedArticle,
  DefaultFeedsResponse,
  ExclusionRule,
  FeedCategoryFilter,
  FeedLanguageFilter,
  FeedSortOrder,
  InteractionEvent,
  KeywordRule,
  KeywordScore,
  RankedArticle,
  SearchFeedsResponse,
  UserSettings,
} from '@/domain/types';
import { createDefaultRepository } from '@/repositories/index';
import {
  DEFAULT_USER_SETTINGS,
  type NewsRepository,
  type NewsStateSnapshot,
} from '@/repositories/types';

const CLICK_DEDUP_WINDOW_MS = 60_000;
const DYNAMIC_CLIENT_TTL_MS = 5 * 60 * 1000;
const MAX_DYNAMIC_CONCURRENCY = 4;
const MAX_ONBOARDING_KEYWORDS = 10;
const MAX_CLIENT_ENRICH_BATCH = 12;
const CLIENT_ENRICH_EXCLUDED_HOSTS = ['news.google.com', 'news.ycombinator.com', 'arxiv.org'];
const CLIENT_HN_STATS_RE = /^Hacker News · \d+ points · \d+ comments$/;

function isClientEnrichableArticle(article: Article): boolean {
  const needsImage = !article.imageUrl;
  const trimmedSummary = article.summary.trim();
  const needsSummary =
    !trimmedSummary ||
    (article.source === 'hn' &&
      (trimmedSummary === 'Hacker News top story' || CLIENT_HN_STATS_RE.test(trimmedSummary)));
  if (!needsImage && !needsSummary) return false;

  try {
    const parsed = new URL(article.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (
      CLIENT_ENRICH_EXCLUDED_HOSTS.some(
        (excluded) => host === excluded || host.endsWith(`.${excluded}`)
      )
    ) {
      return false;
    }
    if (parsed.pathname.toLowerCase().endsWith('.pdf')) return false;
    return true;
  } catch {
    return false;
  }
}

export interface StoreDeps {
  repository?: NewsRepository;
  fetcher?: typeof fetch;
  now?: () => number;
}

export interface QuickExclusionInput {
  targetKeyword?: string;
  targetDisplayLabel?: string;
  excludePhrase: string;
}

export interface NewsStoreState {
  isHydrated: boolean;
  events: InteractionEvent[];
  readArticleIds: string[];
  bookmarks: BookmarkedArticle[];
  rules: KeywordRule[];
  exclusionRules: ExclusionRule[];
  dismissedArticleIds: string[];
  settings: UserSettings;
  keywordScores: KeywordScore[];
  negativeAffinities: Record<string, number>;
  defaultArticles: Article[];
  dynamicArticlesByKey: Record<string, { articles: Article[]; fetchedAt: number }>;
  sourceStatuses: DefaultFeedsResponse['sourceStatuses'] | null;
  isLoadingDefault: boolean;
  defaultError: string | null;
  activeDynamicQueries: string[];
  selectedCategory: FeedCategoryFilter;
  selectedLanguage: FeedLanguageFilter;
  selectedSortOrder: FeedSortOrder;
  activeKeywordFilter: string | null;
  showOnboardingOverride: boolean;
  authEnabled: boolean;
  isAuthenticated: boolean;
  authResolved: boolean;
  isLoginModalOpen: boolean;
  loginModalMessage: string | null;

  hydrate: () => Promise<void>;
  syncFromServer: () => Promise<void>;
  setAuthStatus: (status: { authEnabled: boolean; authenticated: boolean }) => void;
  checkAuthSession: () => Promise<void>;
  openLoginModal: (message?: string) => void;
  closeLoginModal: () => void;
  login: (password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  loadDefaultFeeds: (bypassCache?: boolean) => Promise<void>;
  refreshAllFeeds: () => Promise<void>;
  syncDynamicFeeds: (bypassCache?: boolean) => Promise<void>;
  enrichVisibleArticles: (articles: Article[]) => Promise<void>;
  completeOnboarding: (rawKeywords: string[]) => Promise<void>;
  reopenOnboarding: () => void;
  closeOnboarding: () => void;
  recordArticleClick: (article: Article) => Promise<void>;
  toggleLike: (article: Article) => Promise<void>;
  toggleBookmark: (article: Article) => Promise<void>;
  dismissArticle: (article: Article, quickExclusion?: QuickExclusionInput) => Promise<void>;
  addManualKeyword: (rawKeyword: string) => Promise<void>;
  renameKeyword: (oldKeyword: string, newDisplayLabel: string) => Promise<void>;
  deleteKeyword: (keyword: string) => Promise<void>;
  adjustKeywordBoost: (keyword: string, displayLabel: string, weightDelta: number) => Promise<void>;
  togglePinKeyword: (keyword: string, displayLabel: string) => Promise<void>;
  muteKeyword: (keyword: string, displayLabel?: string) => Promise<void>;
  unmuteKeyword: (keyword: string) => Promise<void>;
  setHalfLifeDays: (days: number) => Promise<void>;
  setColorTheme: (colorTheme: ColorThemeId) => Promise<void>;
  setThemeMode: (themeMode: ThemeMode) => Promise<void>;
  resetHistory: () => Promise<void>;
  addExclusionRule: (input: QuickExclusionInput) => Promise<void>;
  deleteExclusionRule: (id: string) => Promise<void>;
  clearDismissedArticles: () => Promise<void>;
  setSelectedCategory: (category: FeedCategoryFilter) => void;
  setSelectedLanguage: (language: FeedLanguageFilter) => void;
  setSelectedSortOrder: (sortOrder: FeedSortOrder) => void;
  setActiveKeywordFilter: (keyword: string | null) => void;

  getTopKeywords: (limit?: number) => KeywordScore[];
  getVisibleArticles: () => RankedArticle[];
  isArticleLiked: (articleId: string) => boolean;
  isArticleBookmarked: (articleId: string) => boolean;
  isArticleRead: (articleId: string) => boolean;
}

function createId(prefix: string, nowMs: number): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${prefix}-${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
}

function computeAffinityState(
  events: InteractionEvent[],
  rules: KeywordRule[],
  settings: UserSettings,
  nowMs: number
): Pick<NewsStoreState, 'keywordScores' | 'negativeAffinities'> {
  const { activeScores, negativeAffinities } = calculateKeywordAffinities(
    events,
    rules,
    settings.halfLifeDays,
    nowMs
  );
  return {
    keywordScores: activeScores,
    negativeAffinities: Object.fromEntries(negativeAffinities.entries()),
  };
}

function resolveArticleKeywords(article: Article): string[] {
  if (article.keywords.length > 0) {
    return [...article.keywords];
  }
  return extractKeywords({ title: article.title, summary: article.summary });
}

function buildExclusionRule(input: QuickExclusionInput, timestamp: number): ExclusionRule | null {
  const excludePhrase = input.excludePhrase.trim();
  if (!excludePhrase) {
    return null;
  }
  const targetNorm = input.targetKeyword ? normalizeKeyword(input.targetKeyword) : '';
  if (!targetNorm) {
    return {
      id: createId('excl', timestamp),
      excludePhrase,
      createdAt: timestamp,
    };
  }
  return {
    id: createId('excl', timestamp),
    targetKeyword: targetNorm,
    targetDisplayLabel:
      input.targetDisplayLabel?.trim() || input.targetKeyword?.trim() || targetNorm,
    excludePhrase,
    createdAt: timestamp,
  };
}

function getKeywordFromQueryKey(queryKey: string): string {
  const colonIdx = queryKey.indexOf(':');
  const rawKeyword = colonIdx === -1 ? queryKey : queryKey.slice(colonIdx + 1);
  return normalizeKeyword(rawKeyword);
}

function pruneDynamicCacheForKeyword(
  cache: Record<string, { articles: Article[]; fetchedAt: number }>,
  normalizedKeyword: string
): Record<string, { articles: Article[]; fetchedAt: number }> {
  let changed = false;
  const next: Record<string, { articles: Article[]; fetchedAt: number }> = {};
  for (const [key, value] of Object.entries(cache)) {
    if (getKeywordFromQueryKey(key) === normalizedKeyword) {
      changed = true;
      continue;
    }
    next[key] = value;
  }
  return changed ? next : cache;
}

function upsertRuleInList(rules: KeywordRule[], rule: KeywordRule): KeywordRule[] {
  const filtered = rules.filter((item) => normalizeKeyword(item.keyword) !== rule.keyword);
  return [...filtered, rule];
}

function matchesLanguage(article: Article, language: FeedLanguageFilter): boolean {
  return language === 'all' || article.language === language;
}

function matchesKeywordFilter(article: RankedArticle, filter: string | null): boolean {
  if (!filter) return true;
  const normFilter = normalizeKeyword(filter);
  if (!normFilter) return true;
  if (article.matchedKeywords.some((kw) => normalizeKeyword(kw) === normFilter)) {
    return true;
  }
  if (article.keywords.some((kw) => normalizeKeyword(kw) === normFilter)) {
    return true;
  }
  return article.originKeyword ? normalizeKeyword(article.originKeyword) === normFilter : false;
}

/**
 * Create a Zustand store instance orchestrating persistence, feed fetching,
 * concurrency-limited dynamic keyword search, onboarding, exclusions, and keyword CRUD.
 */
export function createNewsStore(deps: StoreDeps = {}) {
  let repoPromise: Promise<NewsRepository> | null = deps.repository
    ? Promise.resolve(deps.repository)
    : null;

  const getRepo = (): Promise<NewsRepository> => {
    if (!repoPromise) {
      repoPromise = createDefaultRepository();
    }
    return repoPromise;
  };

  const fetcher: typeof fetch =
    deps.fetcher ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const now = deps.now ?? (() => Date.now());

  interface InFlightDynamicEntry {
    token: symbol;
    queryKey: string;
    keyword: string;
    label: string;
    storeEpoch: number;
    keyEpoch: number;
  }

  const inFlightEntries = new Map<symbol, InFlightDynamicEntry>();
  const keyEpochs = new Map<string, number>();
  const attemptedEnrichIds = new Set<string>();
  let storeEpoch = 0;
  let latestDefaultRequestId = 0;
  let hydratePromise: Promise<void> | null = null;
  let mutationQueue: Promise<void> = Promise.resolve();

  const enqueueMutation = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = mutationQueue.then(fn, fn);
    mutationQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const isEntryCurrent = (entry: InFlightDynamicEntry): boolean =>
    entry.storeEpoch === storeEpoch && (keyEpochs.get(entry.keyword) ?? 0) === entry.keyEpoch;

  const getActiveDynamicQueries = (): string[] => {
    const labels: string[] = [];
    for (const entry of inFlightEntries.values()) {
      if (isEntryCurrent(entry)) {
        labels.push(entry.label);
      }
    }
    return labels;
  };

  const hasCurrentInFlightQuery = (queryKey: string, keyword: string): boolean => {
    const currentKeyEpoch = keyEpochs.get(keyword) ?? 0;
    for (const entry of inFlightEntries.values()) {
      if (
        entry.queryKey === queryKey &&
        entry.storeEpoch === storeEpoch &&
        entry.keyEpoch === currentKeyEpoch
      ) {
        return true;
      }
    }
    return false;
  };

  const loadSnapshotFromRepo = async (repo: NewsRepository): Promise<NewsStateSnapshot> => {
    if (typeof repo.getStateSnapshot === 'function') {
      return repo.getStateSnapshot();
    }
    const [events, bookmarks, rules, exclusionRules, dismissedArticleIds, settings] =
      await Promise.all([
        repo.getEvents(),
        repo.getBookmarks(),
        repo.getKeywordRules(),
        repo.getExclusionRules(),
        repo.getDismissedArticleIds(),
        repo.getSettings(),
      ]);
    const readArticleIds = Array.from(
      new Set(events.filter((e) => e.type === 'click').map((e) => e.articleId))
    );
    return {
      events,
      readArticleIds,
      bookmarks,
      rules,
      exclusionRules,
      dismissedArticleIds,
      settings,
    };
  };

  return create<NewsStoreState>((set, get) => {
    const requireAuthForMutation = (message?: string): boolean => {
      const state = get();
      if (state.authEnabled && !state.isAuthenticated) {
        set({
          isLoginModalOpen: true,
          loginModalMessage: message ?? '설정을 변경하려면 관리자 로그인이 필요합니다.',
        });
        return false;
      }
      return true;
    };

    const refineEventKeywordsInBackground = (article: Article, recordedEvent: InteractionEvent) => {
      void (async () => {
        try {
          const res = await fetcher('/api/keywords/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              articleId: article.id,
              title: article.title,
              summary: article.summary,
              url: article.url,
              language: article.language,
            }),
          });
          if (!res.ok) return;
          const data = (await res.json()) as { keywords?: unknown };
          if (!Array.isArray(data.keywords)) return;
          const refined = data.keywords
            .filter((k): k is string => typeof k === 'string')
            .map((k) => k.trim())
            .filter((k) => k.length > 0);
          if (refined.length === 0) return;

          const initialNorm = new Set(recordedEvent.keywords.map(normalizeKeyword));
          const refinedNorm = new Set(refined.map(normalizeKeyword));
          const isSame =
            initialNorm.size === refinedNorm.size &&
            Array.from(refinedNorm).every((k) => initialNorm.has(k));
          if (isSame) return;

          const updated = await enqueueMutation(async () => {
            const targetExists = get().events.some((ev) => ev.id === recordedEvent.id);
            if (!targetExists) return false;

            const repo = await getRepo();
            await repo.updateEventKeywords?.(recordedEvent.id, refined);

            const updateTime = now();
            set((state) => {
              const events = state.events.map((ev) =>
                ev.id === recordedEvent.id ? { ...ev, keywords: refined } : ev
              );
              const defaultArticles = state.defaultArticles.map((item) =>
                item.id === article.id ? { ...item, keywords: refined } : item
              );
              const dynamicArticlesByKey: NewsStoreState['dynamicArticlesByKey'] = {};
              for (const [key, entry] of Object.entries(state.dynamicArticlesByKey)) {
                dynamicArticlesByKey[key] = {
                  ...entry,
                  articles: entry.articles.map((item) =>
                    item.id === article.id ? { ...item, keywords: refined } : item
                  ),
                };
              }
              return {
                events,
                defaultArticles,
                dynamicArticlesByKey,
                ...computeAffinityState(events, state.rules, state.settings, updateTime),
              };
            });
            return true;
          });

          if (updated) {
            await get().syncDynamicFeeds(false);
          }
        } catch {
          // Ignore background AI refinement errors; heuristic keywords remain persisted.
        }
      })();
    };

    return {
      isHydrated: false,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: [],
      dynamicArticlesByKey: {},
      sourceStatuses: null,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: false,
      isLoginModalOpen: false,
      loginModalMessage: null,

      setAuthStatus(status: { authEnabled: boolean; authenticated: boolean }) {
        set({
          authEnabled: status.authEnabled,
          isAuthenticated: status.authEnabled ? status.authenticated : true,
          authResolved: true,
        });
      },

      async checkAuthSession() {
        try {
          const res = await fetcher('/api/auth/session', { cache: 'no-store' });
          if (!res.ok) return;
          const data = (await res.json()) as { authEnabled?: boolean; authenticated?: boolean };
          if (typeof data.authEnabled === 'boolean' && typeof data.authenticated === 'boolean') {
            set({
              authEnabled: data.authEnabled,
              isAuthenticated: data.authEnabled ? data.authenticated : true,
              authResolved: true,
            });
          }
        } catch {
          // Ignore transient network errors when checking session.
        }
      },

      openLoginModal(message?: string) {
        set({
          isLoginModalOpen: true,
          loginModalMessage: message ?? '설정을 변경하려면 관리자 로그인이 필요합니다.',
        });
      },

      closeLoginModal() {
        set({ isLoginModalOpen: false, loginModalMessage: null });
      },

      async login(password: string) {
        try {
          const res = await fetcher('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            authenticated?: boolean;
            authEnabled?: boolean;
            error?: string;
          };
          if (!res.ok || !data.authenticated) {
            return { ok: false, error: data.error ?? '비밀번호가 올바르지 않습니다.' };
          }
          set({
            authEnabled: data.authEnabled ?? get().authEnabled,
            isAuthenticated: true,
            authResolved: true,
            isLoginModalOpen: false,
            loginModalMessage: null,
          });
          return { ok: true };
        } catch {
          return { ok: false, error: '로그인 요청 중 오류가 발생했습니다.' };
        }
      },

      async logout() {
        try {
          await fetcher('/api/auth/logout', { method: 'POST' });
        } catch {
          // Proceed with local sign-out state even if network request fails.
        }
        set((state) => ({
          isAuthenticated: state.authEnabled ? false : true,
          authResolved: true,
          showOnboardingOverride: false,
        }));
      },

      hydrate() {
        if (get().isHydrated) {
          return Promise.resolve();
        }
        if (hydratePromise) {
          return hydratePromise;
        }

        hydratePromise = (async () => {
          try {
            await enqueueMutation(async () => {
              const repo = await getRepo();
              const snapshot = await loadSnapshotFromRepo(repo);
              const cookiePrefs = readHeaderPreferencesCookie();
              applyThemeToDocument(snapshot.settings.colorTheme, snapshot.settings.themeMode);

              set((state) => ({
                isHydrated: true,
                events: snapshot.events,
                readArticleIds: snapshot.readArticleIds,
                bookmarks: snapshot.bookmarks,
                rules: snapshot.rules,
                exclusionRules: snapshot.exclusionRules,
                dismissedArticleIds: snapshot.dismissedArticleIds,
                settings: snapshot.settings,
                selectedLanguage: cookiePrefs.language ?? state.selectedLanguage,
                selectedSortOrder: cookiePrefs.sortOrder ?? state.selectedSortOrder,
                ...computeAffinityState(snapshot.events, snapshot.rules, snapshot.settings, now()),
              }));
            });

            await Promise.all([get().loadDefaultFeeds(false), get().syncDynamicFeeds(false)]);
          } finally {
            hydratePromise = null;
          }
        })();

        return hydratePromise;
      },

      async syncFromServer() {
        if (!get().isHydrated) {
          return;
        }
        try {
          await enqueueMutation(async () => {
            const repo = await getRepo();
            const snapshot = await loadSnapshotFromRepo(repo);
            applyThemeToDocument(snapshot.settings.colorTheme, snapshot.settings.themeMode);
            set({
              events: snapshot.events,
              readArticleIds: snapshot.readArticleIds,
              bookmarks: snapshot.bookmarks,
              rules: snapshot.rules,
              exclusionRules: snapshot.exclusionRules,
              dismissedArticleIds: snapshot.dismissedArticleIds,
              settings: snapshot.settings,
              ...computeAffinityState(snapshot.events, snapshot.rules, snapshot.settings, now()),
            });
          });
          await get().syncDynamicFeeds(false);
        } catch {
          // Ignore transient background sync errors (e.g., temporary offline).
        }
      },

      async loadDefaultFeeds(bypassCache = false) {
        const requestId = latestDefaultRequestId + 1;
        latestDefaultRequestId = requestId;
        set({ isLoadingDefault: true, defaultError: null });
        const url = bypassCache ? '/api/feeds/default?refresh=1' : '/api/feeds/default';

        try {
          const response = await fetcher(url);
          if (!response.ok) {
            throw new Error(`Failed to load default feeds (HTTP ${response.status})`);
          }
          const data = (await response.json()) as DefaultFeedsResponse;
          if (requestId !== latestDefaultRequestId) {
            return;
          }
          set({
            defaultArticles: data.articles,
            sourceStatuses: data.sourceStatuses,
            isLoadingDefault: false,
            defaultError: null,
          });
        } catch (error) {
          if (requestId !== latestDefaultRequestId) {
            return;
          }
          set({
            isLoadingDefault: false,
            defaultError: error instanceof Error ? error.message : 'Failed to load default feeds',
          });
        }
      },

      async refreshAllFeeds() {
        attemptedEnrichIds.clear();
        await Promise.all([get().loadDefaultFeeds(true), get().syncDynamicFeeds(true)]);
      },

      async enrichVisibleArticles(articles: Article[]) {
        const allPending: Article[] = [];
        for (const article of articles) {
          if (allPending.length >= MAX_CLIENT_ENRICH_BATCH * 2) break;
          if (attemptedEnrichIds.has(article.id)) continue;
          if (!isClientEnrichableArticle(article)) continue;
          attemptedEnrichIds.add(article.id);
          allPending.push(article);
        }
        if (allPending.length === 0) return;

        for (let offset = 0; offset < allPending.length; offset += MAX_CLIENT_ENRICH_BATCH) {
          const pending = allPending.slice(offset, offset + MAX_CLIENT_ENRICH_BATCH);
          try {
            const response = await fetcher('/api/articles/enrich', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                articles: pending.map((a) => ({
                  id: a.id,
                  url: a.url,
                  title: a.title,
                  summary: a.summary,
                  source: a.source,
                  sourceLabel: a.sourceLabel,
                  imageUrl: a.imageUrl,
                })),
              }),
            });
            if (!response.ok) continue;

            const payload = (await response.json()) as {
              enriched?: Record<string, { imageUrl?: string; summary?: string }>;
            };
            const enrichedMap = payload?.enriched;
            if (!enrichedMap || typeof enrichedMap !== 'object') continue;
            const patchedIds = Object.keys(enrichedMap);
            if (patchedIds.length === 0) continue;

            const applyPatch = (item: Article): Article => {
              const patch = enrichedMap[item.id];
              if (!patch) return item;
              const nextImageUrl = item.imageUrl ?? patch.imageUrl;
              const nextSummary =
                patch.summary &&
                (!item.summary.trim() ||
                  (item.source === 'hn' &&
                    (item.summary.trim() === 'Hacker News top story' ||
                      CLIENT_HN_STATS_RE.test(item.summary.trim()))))
                  ? patch.summary
                  : item.summary;
              if (nextImageUrl === item.imageUrl && nextSummary === item.summary) {
                return item;
              }
              return {
                ...item,
                summary: nextSummary,
                ...(nextImageUrl ? { imageUrl: nextImageUrl } : {}),
              };
            };

            set((state) => {
              const defaultArticles = state.defaultArticles.map(applyPatch);
              const dynamicArticlesByKey: NewsStoreState['dynamicArticlesByKey'] = {};
              for (const [key, entry] of Object.entries(state.dynamicArticlesByKey)) {
                dynamicArticlesByKey[key] = {
                  ...entry,
                  articles: entry.articles.map(applyPatch),
                };
              }
              return { defaultArticles, dynamicArticlesByKey };
            });
          } catch {
            // Non-fatal progressive enrichment error; keep RSS article data as-is.
          }
        }
      },

      async syncDynamicFeeds(bypassCache = false) {
        const { keywordScores, settings, selectedLanguage, dynamicArticlesByKey } = get();
        const specs = selectDynamicQuerySpecs(
          keywordScores,
          settings.maxDynamicKeywords,
          selectedLanguage
        );
        const currentTime = now();

        const needed = specs.filter((spec) => {
          if (hasCurrentInFlightQuery(spec.queryKey, spec.keyword)) {
            return false;
          }
          if (bypassCache) {
            return true;
          }
          const existing = dynamicArticlesByKey[spec.queryKey];
          if (!existing) {
            return true;
          }
          return currentTime - existing.fetchedAt >= DYNAMIC_CLIENT_TTL_MS;
        });

        if (needed.length === 0) {
          return;
        }

        const queue = needed.map((spec) => {
          const token = Symbol(spec.queryKey);
          const entry: InFlightDynamicEntry = {
            token,
            queryKey: spec.queryKey,
            keyword: spec.keyword,
            label: spec.displayLabel,
            storeEpoch,
            keyEpoch: keyEpochs.get(spec.keyword) ?? 0,
          };
          inFlightEntries.set(token, entry);
          return { spec, entry };
        });
        set({ activeDynamicQueries: getActiveDynamicQueries() });

        let nextIndex = 0;
        const workerCount = Math.min(MAX_DYNAMIC_CONCURRENCY, queue.length);

        const runWorker = async () => {
          while (nextIndex < queue.length) {
            const { spec, entry } = queue[nextIndex];
            nextIndex += 1;

            try {
              if (!isEntryCurrent(entry)) {
                continue;
              }
              const params = new URLSearchParams({
                q: spec.displayLabel,
                lang: spec.lang,
              });
              if (bypassCache) {
                params.set('refresh', '1');
              }
              const response = await fetcher(`/api/feeds/search?${params.toString()}`);
              if (!response.ok) {
                continue;
              }
              const data = (await response.json()) as SearchFeedsResponse;
              if (!isEntryCurrent(entry)) {
                continue;
              }

              const articles = data.articles.map((article) => ({
                ...article,
                originKeyword: article.originKeyword ?? spec.displayLabel,
              }));
              const fetchedAt = now();

              set((state) => ({
                dynamicArticlesByKey: {
                  ...state.dynamicArticlesByKey,
                  [spec.queryKey]: { articles, fetchedAt },
                },
              }));
            } catch {
              // Preserve existing cached articles when an individual search request fails.
            } finally {
              inFlightEntries.delete(entry.token);
              set({ activeDynamicQueries: getActiveDynamicQueries() });
            }
          }
        };

        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      },

      async completeOnboarding(rawKeywords: string[]) {
        if (!requireAuthForMutation('관심 키워드를 저장하려면 로그인이 필요합니다.')) {
          return;
        }
        const validKeywords: Array<{ normalized: string; displayLabel: string }> = [];
        const seen = new Set<string>();

        for (const raw of rawKeywords) {
          const displayLabel = raw.trim();
          const normalized = normalizeKeyword(displayLabel);
          if (normalized.length < 2 || seen.has(normalized)) {
            continue;
          }
          seen.add(normalized);
          validKeywords.push({ normalized, displayLabel });
          if (validKeywords.length >= MAX_ONBOARDING_KEYWORDS) {
            break;
          }
        }

        await enqueueMutation(async () => {
          const repo = await getRepo();
          const timestamp = now();
          const currentRules = get().rules;
          const unmutedKeys = new Set<string>();
          const addedEvents: InteractionEvent[] = [];

          for (const { normalized, displayLabel } of validKeywords) {
            const existingRule = currentRules.find(
              (rule) => normalizeKeyword(rule.keyword) === normalized
            );
            if (existingRule?.status === 'muted') {
              await repo.deleteKeywordRule(normalized);
              unmutedKeys.add(normalized);
            }

            const event: InteractionEvent = {
              id: createId('ev', timestamp),
              articleId: `manual:${normalized}`,
              keywords: [displayLabel],
              weight: EVENT_WEIGHTS.manual_boost,
              type: 'manual_boost',
              timestamp,
            };
            await repo.addEvent(event);
            addedEvents.push(event);
          }

          const nextSettings: UserSettings = {
            ...get().settings,
            onboardingCompleted: true,
          };
          await repo.saveSettings(nextSettings);

          set((state) => {
            const events =
              addedEvents.length > 0 ? [...state.events, ...addedEvents] : state.events;
            const rules =
              unmutedKeys.size > 0
                ? state.rules.filter((rule) => !unmutedKeys.has(normalizeKeyword(rule.keyword)))
                : state.rules;
            return {
              events,
              rules,
              settings: nextSettings,
              showOnboardingOverride: false,
              ...computeAffinityState(events, rules, nextSettings, timestamp),
            };
          });
        });

        await get().syncDynamicFeeds(false);
      },

      reopenOnboarding() {
        if (!requireAuthForMutation('초기 키워드 설정을 열려면 로그인이 필요합니다.')) {
          return;
        }
        set({ showOnboardingOverride: true });
      },

      closeOnboarding() {
        set({ showOnboardingOverride: false });
      },

      async recordArticleClick(article: Article) {
        // Keep article reading frictionless for guests; only persist clicks when authenticated.
        if (get().authEnabled && !get().isAuthenticated) {
          return;
        }
        const recordedEvent = await enqueueMutation(async () => {
          const timestamp = now();
          const hasRecentClick = get().events.some(
            (event) =>
              event.type === 'click' &&
              event.articleId === article.id &&
              timestamp - event.timestamp >= 0 &&
              timestamp - event.timestamp < CLICK_DEDUP_WINDOW_MS
          );
          if (hasRecentClick) {
            return null;
          }

          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: article.id,
            keywords: resolveArticleKeywords(article),
            weight: EVENT_WEIGHTS.click,
            type: 'click',
            timestamp,
          };

          const repo = await getRepo();
          await repo.addEvent(event);

          set((state) => {
            const events = [...state.events, event];
            const readArticleIds = state.readArticleIds.includes(article.id)
              ? state.readArticleIds
              : [article.id, ...state.readArticleIds];
            return {
              events,
              readArticleIds,
              ...computeAffinityState(events, state.rules, state.settings, timestamp),
            };
          });
          return event;
        });

        if (recordedEvent) {
          refineEventKeywordsInBackground(article, recordedEvent);
          await get().syncDynamicFeeds(false);
        }
      },

      async toggleLike(article: Article) {
        if (!requireAuthForMutation('좋아요를 저장하려면 로그인이 필요합니다.')) {
          return;
        }
        const recordedEvent = await enqueueMutation(async () => {
          const currentlyLiked = get().events.some(
            (event) => event.articleId === article.id && event.type === 'like'
          );
          const repo = await getRepo();
          const timestamp = now();

          if (currentlyLiked) {
            await repo.removeEventsByArticleAndType(article.id, 'like');
            set((state) => {
              const events = state.events.filter(
                (event) => !(event.articleId === article.id && event.type === 'like')
              );
              return {
                events,
                ...computeAffinityState(events, state.rules, state.settings, timestamp),
              };
            });
            return null;
          }

          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: article.id,
            keywords: resolveArticleKeywords(article),
            weight: EVENT_WEIGHTS.like,
            type: 'like',
            timestamp,
          };
          await repo.addEvent(event);

          set((state) => {
            const events = [...state.events, event];
            return {
              events,
              ...computeAffinityState(events, state.rules, state.settings, timestamp),
            };
          });
          return event;
        });

        if (recordedEvent) {
          refineEventKeywordsInBackground(article, recordedEvent);
          await get().syncDynamicFeeds(false);
        }
      },

      async toggleBookmark(article: Article) {
        if (!requireAuthForMutation('북마크를 저장하려면 로그인이 필요합니다.')) {
          return;
        }
        const recordedEvent = await enqueueMutation(async () => {
          const currentlyBookmarked = get().bookmarks.some(
            (bookmark) => bookmark.articleId === article.id
          );
          const repo = await getRepo();
          const timestamp = now();

          if (currentlyBookmarked) {
            await Promise.all([
              repo.removeBookmark(article.id),
              repo.removeEventsByArticleAndType(article.id, 'bookmark'),
            ]);
            set((state) => {
              const bookmarks = state.bookmarks.filter((item) => item.articleId !== article.id);
              const events = state.events.filter(
                (event) => !(event.articleId === article.id && event.type === 'bookmark')
              );
              return {
                bookmarks,
                events,
                ...computeAffinityState(events, state.rules, state.settings, timestamp),
              };
            });
            return null;
          }

          const bookmark: BookmarkedArticle = {
            articleId: article.id,
            article: {
              ...article,
              keywords: [...article.keywords],
            },
            bookmarkedAt: timestamp,
          };
          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: article.id,
            keywords: resolveArticleKeywords(article),
            weight: EVENT_WEIGHTS.bookmark,
            type: 'bookmark',
            timestamp,
          };

          await Promise.all([repo.saveBookmark(bookmark), repo.addEvent(event)]);

          set((state) => {
            const bookmarks = [
              bookmark,
              ...state.bookmarks.filter((item) => item.articleId !== article.id),
            ].sort((a, b) => b.bookmarkedAt - a.bookmarkedAt);
            const events = [...state.events, event];
            return {
              bookmarks,
              events,
              ...computeAffinityState(events, state.rules, state.settings, timestamp),
            };
          });
          return event;
        });

        if (recordedEvent) {
          refineEventKeywordsInBackground(article, recordedEvent);
          await get().syncDynamicFeeds(false);
        }
      },

      async dismissArticle(article: Article, quickExclusion?: QuickExclusionInput) {
        if (!requireAuthForMutation('기사 숨김 및 제외 규칙을 적용하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const timestamp = now();
          const repo = await getRepo();
          const rule = quickExclusion ? buildExclusionRule(quickExclusion, timestamp) : null;
          const dislikeEvent: InteractionEvent | null = rule
            ? null
            : {
                id: createId('ev', timestamp),
                articleId: article.id,
                keywords: resolveArticleKeywords(article),
                weight: EVENT_WEIGHTS.dislike,
                type: 'dislike',
                timestamp,
              };

          const writes: Promise<void>[] = [repo.addDismissedArticleId(article.id)];
          if (rule) {
            writes.push(repo.addExclusionRule(rule));
          }
          if (dislikeEvent) {
            writes.push(repo.addEvent(dislikeEvent));
          }
          await Promise.all(writes);

          set((state) => {
            const dismissedArticleIds = state.dismissedArticleIds.includes(article.id)
              ? state.dismissedArticleIds
              : [...state.dismissedArticleIds, article.id];
            const events = dislikeEvent ? [...state.events, dislikeEvent] : state.events;
            const exclusionRules = rule ? [rule, ...state.exclusionRules] : state.exclusionRules;
            return {
              dismissedArticleIds,
              events,
              exclusionRules,
              ...(dislikeEvent
                ? computeAffinityState(events, state.rules, state.settings, timestamp)
                : {}),
            };
          });
        });
      },

      async addManualKeyword(rawKeyword: string) {
        if (!requireAuthForMutation('관심 키워드를 추가하려면 로그인이 필요합니다.')) {
          return;
        }
        const displayLabel = rawKeyword.trim();
        const normalized = normalizeKeyword(displayLabel);
        if (normalized.length < 2) {
          return;
        }

        await enqueueMutation(async () => {
          const repo = await getRepo();
          const timestamp = now();
          const existingRule = get().rules.find(
            (rule) => normalizeKeyword(rule.keyword) === normalized
          );
          const shouldUnmute = existingRule?.status === 'muted';
          if (shouldUnmute) {
            await repo.deleteKeywordRule(normalized);
          }

          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: `manual:${normalized}`,
            keywords: [displayLabel],
            weight: EVENT_WEIGHTS.manual_boost,
            type: 'manual_boost',
            timestamp,
          };
          await repo.addEvent(event);

          set((state) => {
            const rules = shouldUnmute
              ? state.rules.filter((rule) => normalizeKeyword(rule.keyword) !== normalized)
              : state.rules;
            const events = [...state.events, event];
            return {
              rules,
              events,
              ...computeAffinityState(events, rules, state.settings, timestamp),
            };
          });
        });

        await get().syncDynamicFeeds(false);
      },

      async renameKeyword(oldKeyword: string, newDisplayLabel: string) {
        if (!requireAuthForMutation('키워드를 수정하려면 로그인이 필요합니다.')) {
          return;
        }
        const oldNorm = normalizeKeyword(oldKeyword);
        const newTrimmed = newDisplayLabel.trim();
        const newNorm = normalizeKeyword(newTrimmed);
        if (!oldNorm || !newNorm) {
          return;
        }

        await enqueueMutation(async () => {
          const repo = await getRepo();
          await repo.renameKeyword(oldKeyword, newTrimmed);
          const [events, rules, exclusionRules] = await Promise.all([
            repo.getEvents(),
            repo.getKeywordRules(),
            repo.getExclusionRules(),
          ]);

          if (oldNorm !== newNorm) {
            keyEpochs.set(oldNorm, (keyEpochs.get(oldNorm) ?? 0) + 1);
          }

          set((state) => {
            const activeKeywordFilter =
              state.activeKeywordFilter && normalizeKeyword(state.activeKeywordFilter) === oldNorm
                ? newNorm
                : state.activeKeywordFilter;
            const dynamicArticlesByKey =
              oldNorm !== newNorm
                ? pruneDynamicCacheForKeyword(state.dynamicArticlesByKey, oldNorm)
                : state.dynamicArticlesByKey;
            return {
              events,
              rules,
              exclusionRules,
              activeKeywordFilter,
              dynamicArticlesByKey,
              activeDynamicQueries: getActiveDynamicQueries(),
              ...computeAffinityState(events, rules, state.settings, now()),
            };
          });
        });

        await get().syncDynamicFeeds(false);
      },

      async deleteKeyword(keyword: string) {
        if (!requireAuthForMutation('키워드를 삭제하려면 로그인이 필요합니다.')) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        await enqueueMutation(async () => {
          const repo = await getRepo();
          await repo.deleteKeyword(keyword);
          const [events, rules] = await Promise.all([repo.getEvents(), repo.getKeywordRules()]);

          keyEpochs.set(norm, (keyEpochs.get(norm) ?? 0) + 1);

          set((state) => {
            const activeKeywordFilter =
              state.activeKeywordFilter && normalizeKeyword(state.activeKeywordFilter) === norm
                ? null
                : state.activeKeywordFilter;
            const dynamicArticlesByKey = pruneDynamicCacheForKeyword(
              state.dynamicArticlesByKey,
              norm
            );
            return {
              events,
              rules,
              activeKeywordFilter,
              dynamicArticlesByKey,
              activeDynamicQueries: getActiveDynamicQueries(),
              ...computeAffinityState(events, rules, state.settings, now()),
            };
          });
        });

        await get().syncDynamicFeeds(false);
      },

      async adjustKeywordBoost(keyword: string, displayLabel: string, weightDelta: number) {
        if (!requireAuthForMutation('키워드 점수를 조정하려면 로그인이 필요합니다.')) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm || !Number.isFinite(weightDelta) || weightDelta === 0) {
          return;
        }

        await enqueueMutation(async () => {
          const trimmedLabel = displayLabel.trim() || keyword.trim() || norm;
          const timestamp = now();
          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: `admin-adjust:${norm}:${timestamp}`,
            keywords: [trimmedLabel],
            weight: weightDelta,
            type: weightDelta >= 0 ? 'manual_boost' : 'dislike',
            timestamp,
          };

          const repo = await getRepo();
          await repo.addEvent(event);

          set((state) => {
            const events = [...state.events, event];
            return {
              events,
              ...computeAffinityState(events, state.rules, state.settings, timestamp),
            };
          });
        });

        await get().syncDynamicFeeds(false);
      },

      async togglePinKeyword(keyword: string, displayLabel: string) {
        if (!requireAuthForMutation('키워드 고정 설정을 변경하려면 로그인이 필요합니다.')) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        const shouldSync = await enqueueMutation(async () => {
          const existing = get().rules.find((rule) => normalizeKeyword(rule.keyword) === norm);
          const repo = await getRepo();
          const timestamp = now();

          if (existing?.status === 'pinned') {
            await repo.deleteKeywordRule(norm);
            set((state) => {
              const rules = state.rules.filter((rule) => normalizeKeyword(rule.keyword) !== norm);
              return {
                rules,
                ...computeAffinityState(state.events, rules, state.settings, timestamp),
              };
            });
            return false;
          }

          const rule: KeywordRule = {
            keyword: norm,
            displayLabel: displayLabel.trim() || existing?.displayLabel || norm,
            status: 'pinned',
            updatedAt: timestamp,
          };
          await repo.upsertKeywordRule(rule);

          set((state) => {
            const rules = upsertRuleInList(state.rules, rule);
            return {
              rules,
              ...computeAffinityState(state.events, rules, state.settings, timestamp),
            };
          });
          return true;
        });

        if (shouldSync) {
          await get().syncDynamicFeeds(false);
        }
      },

      async muteKeyword(keyword: string, displayLabel?: string) {
        if (!requireAuthForMutation('키워드를 숨기려면 로그인이 필요합니다.')) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        await enqueueMutation(async () => {
          const existing = get().rules.find((rule) => normalizeKeyword(rule.keyword) === norm);
          const timestamp = now();
          const rule: KeywordRule = {
            keyword: norm,
            displayLabel: displayLabel?.trim() || existing?.displayLabel || keyword.trim() || norm,
            status: 'muted',
            updatedAt: timestamp,
          };

          const repo = await getRepo();
          await repo.upsertKeywordRule(rule);

          set((state) => {
            const rules = upsertRuleInList(state.rules, rule);
            const activeKeywordFilter =
              state.activeKeywordFilter && normalizeKeyword(state.activeKeywordFilter) === norm
                ? null
                : state.activeKeywordFilter;
            return {
              rules,
              activeKeywordFilter,
              ...computeAffinityState(state.events, rules, state.settings, timestamp),
            };
          });
        });
      },

      async unmuteKeyword(keyword: string) {
        if (!requireAuthForMutation('숨긴 키워드를 복원하려면 로그인이 필요합니다.')) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        const shouldSync = await enqueueMutation(async () => {
          const existing = get().rules.find((rule) => normalizeKeyword(rule.keyword) === norm);
          if (!existing || existing.status !== 'muted') {
            return false;
          }

          const repo = await getRepo();
          await repo.deleteKeywordRule(norm);

          set((state) => {
            const rules = state.rules.filter((rule) => normalizeKeyword(rule.keyword) !== norm);
            return {
              rules,
              ...computeAffinityState(state.events, rules, state.settings, now()),
            };
          });
          return true;
        });

        if (shouldSync) {
          await get().syncDynamicFeeds(false);
        }
      },

      async setHalfLifeDays(days: number) {
        if (!requireAuthForMutation('반감기 설정을 변경하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const halfLifeDays = clampHalfLifeDays(days);
          const repo = await getRepo();
          const nextSettings: UserSettings = {
            ...get().settings,
            halfLifeDays,
          };
          await repo.saveSettings(nextSettings);

          set((state) => ({
            settings: nextSettings,
            ...computeAffinityState(state.events, state.rules, nextSettings, now()),
          }));
        });

        await get().syncDynamicFeeds(false);
      },

      async setColorTheme(colorTheme: ColorThemeId) {
        if (!isValidColorTheme(colorTheme)) return;
        if (!requireAuthForMutation('컬러 테마를 변경하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const repo = await getRepo();
          const nextSettings: UserSettings = {
            ...get().settings,
            colorTheme,
          };
          await repo.saveSettings(nextSettings);
          applyThemeToDocument(nextSettings.colorTheme, nextSettings.themeMode);
          set({ settings: nextSettings });
        });
      },

      async setThemeMode(themeMode: ThemeMode) {
        if (!isValidThemeMode(themeMode)) return;
        if (!requireAuthForMutation('외관 모드를 변경하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const repo = await getRepo();
          const nextSettings: UserSettings = {
            ...get().settings,
            themeMode,
          };
          await repo.saveSettings(nextSettings);
          applyThemeToDocument(nextSettings.colorTheme, nextSettings.themeMode);
          set({ settings: nextSettings });
        });
      },

      async resetHistory() {
        if (!requireAuthForMutation('관심 기록을 초기화하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const repo = await getRepo();
          await repo.clearEvents();
          storeEpoch += 1;

          set((state) => ({
            events: [],
            readArticleIds: [],
            dynamicArticlesByKey: {},
            activeKeywordFilter: null,
            activeDynamicQueries: getActiveDynamicQueries(),
            ...computeAffinityState([], state.rules, state.settings, now()),
          }));
        });
      },

      async addExclusionRule(input: QuickExclusionInput) {
        if (!requireAuthForMutation('제외 규칙을 추가하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const rule = buildExclusionRule(input, now());
          if (!rule) {
            return;
          }

          const repo = await getRepo();
          await repo.addExclusionRule(rule);

          set((state) => ({
            exclusionRules: [rule, ...state.exclusionRules],
          }));
        });
      },

      async deleteExclusionRule(id: string) {
        if (!requireAuthForMutation('제외 규칙을 삭제하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const repo = await getRepo();
          await repo.deleteExclusionRule(id);

          set((state) => ({
            exclusionRules: state.exclusionRules.filter((rule) => rule.id !== id),
          }));
        });
      },

      async clearDismissedArticles() {
        if (!requireAuthForMutation('숨긴 기사를 초기화하려면 로그인이 필요합니다.')) {
          return;
        }
        await enqueueMutation(async () => {
          const repo = await getRepo();
          await repo.clearDismissedArticleIds();
          set({ dismissedArticleIds: [] });
        });
      },

      setSelectedCategory(category: FeedCategoryFilter) {
        set({ selectedCategory: category });
      },

      setSelectedLanguage(language: FeedLanguageFilter) {
        writeLanguageCookie(language);
        set({ selectedLanguage: language });
        void get().syncDynamicFeeds(false);
      },

      setSelectedSortOrder(sortOrder: FeedSortOrder) {
        writeSortOrderCookie(sortOrder);
        set({ selectedSortOrder: sortOrder });
      },

      setActiveKeywordFilter(keyword: string | null) {
        const normalized = keyword ? normalizeKeyword(keyword) : '';
        set({ activeKeywordFilter: normalized || null });
      },

      getTopKeywords(limit = 30) {
        return get().keywordScores.slice(0, limit);
      },

      getVisibleArticles() {
        const {
          selectedCategory,
          selectedLanguage,
          activeKeywordFilter,
          bookmarks,
          defaultArticles,
          dynamicArticlesByKey,
          keywordScores,
          settings,
          exclusionRules,
          dismissedArticleIds,
          negativeAffinities,
        } = get();

        if (selectedCategory === 'bookmarks') {
          return bookmarks
            .map((bookmark): RankedArticle => ({
              ...bookmark.article,
              matchedKeywords: [],
              interestScore: 0,
              freshnessScore: 0,
              finalScore: 0,
            }))
            .filter(
              (article) =>
                matchesLanguage(article, selectedLanguage) &&
                matchesKeywordFilter(article, activeKeywordFilter)
            );
        }

        const activeSpecs = selectDynamicQuerySpecs(
          keywordScores,
          settings.maxDynamicKeywords,
          selectedLanguage
        );
        const activeOriginKeywords = new Set<string>(activeSpecs.map((spec) => spec.keyword));

        const dynamicArticles: Article[] = [];
        for (const spec of activeSpecs) {
          const entry = dynamicArticlesByKey[spec.queryKey];
          if (entry) {
            dynamicArticles.push(...entry.articles);
          }
        }

        const ranked = rankAndBlendArticles(
          [...defaultArticles, ...dynamicArticles],
          keywordScores,
          activeOriginKeywords,
          now(),
          {
            exclusionRules,
            dismissedArticleIds: new Set(dismissedArticleIds),
            negativeAffinities: new Map(Object.entries(negativeAffinities)),
            activeScores: keywordScores,
          }
        );

        const filtered = ranked.filter((article) => {
          if (!matchesLanguage(article, selectedLanguage)) {
            return false;
          }
          if (selectedCategory === 'personalized') {
            const normOrigin = article.originKeyword ? normalizeKeyword(article.originKeyword) : '';
            const hasActiveOrigin = Boolean(normOrigin && activeOriginKeywords.has(normOrigin));
            if (article.interestScore <= 0 && !hasActiveOrigin) {
              return false;
            }
          } else if (selectedCategory === 'general') {
            if (article.category !== 'general') {
              return false;
            }
          } else if (selectedCategory === 'tech') {
            if (article.category !== 'tech') {
              return false;
            }
          } else if (selectedCategory === 'science-math') {
            if (article.category !== 'science' && article.category !== 'math') {
              return false;
            }
          }
          return matchesKeywordFilter(article, activeKeywordFilter);
        });

        if (get().selectedSortOrder === 'latest') {
          return [...filtered].sort((a, b) => {
            const timeA = Date.parse(a.publishedAt);
            const timeB = Date.parse(b.publishedAt);
            const safeA = Number.isFinite(timeA) ? timeA : 0;
            const safeB = Number.isFinite(timeB) ? timeB : 0;
            return safeB - safeA || b.finalScore - a.finalScore;
          });
        }

        return filtered;
      },

      isArticleLiked(articleId: string) {
        return get().events.some((event) => event.articleId === articleId && event.type === 'like');
      },

      isArticleBookmarked(articleId: string) {
        return get().bookmarks.some((bookmark) => bookmark.articleId === articleId);
      },

      isArticleRead(articleId: string) {
        const state = get();
        return (
          state.readArticleIds.includes(articleId) ||
          state.events.some((event) => event.articleId === articleId && event.type === 'click')
        );
      },
    };
  });
}

export const useNewsStore = createNewsStore();
