import { create } from 'zustand';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { isKeywordExpression, parseKeywordExpression } from '@/domain/keywords/query-expression';
import {
  readHeaderPreferencesCookie,
  writeLanguageCookie,
  writeSortOrderCookie,
} from '@/domain/preferences-cookie';
import { rankAndBlendArticles } from '@/domain/scoring/feed-ranker';
import {
  EVENT_WEIGHTS,
  clampHalfLifeDays,
  selectDynamicQuerySpecs,
} from '@/domain/scoring/time-decay';
import {
  applyThemeToDocument,
  COLOR_THEME_OPTIONS,
  type ColorThemeId,
  isValidColorTheme,
  isValidThemeMode,
  type ThemeMode,
} from '@/domain/theme';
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
  OfflineArticleRecord,
  RankedArticle,
  SearchFeedsResponse,
  UserSettings,
} from '@/domain/types';
import { AuthRequiredError } from '@/repositories/http-repository';
import { createDefaultRepository } from '@/repositories/index';
import { createDefaultOfflineCache, type OfflineCacheStore } from '@/repositories/offline-cache';
import { DEFAULT_USER_SETTINGS, type NewsRepository } from '@/repositories/types';
import {
  applyArticleEnrichPatch,
  buildExclusionRule,
  computeAffinityState,
  createId,
  isClientEnrichableArticle,
  loadSnapshotFromRepo,
  matchesKeywordFilter,
  matchesLanguage,
  matchesSearchQuery,
  mergeKeywordsWithMatchedExpressions,
  pruneDynamicCacheForKeyword,
  resolveArticleKeywords,
  upsertRuleInList,
  type ArticleEnrichPatch,
  type QuickExclusionInput,
} from './store-helpers';

export type { QuickExclusionInput };

const DYNAMIC_CLIENT_TTL_MS = 5 * 60 * 1000;
const MAX_DYNAMIC_CONCURRENCY = 4;
const MAX_ONBOARDING_KEYWORDS = 10;
const MAX_CLIENT_ENRICH_BATCH = 12;
const MAX_ATTEMPTED_ENRICH_IDS = 500;
const MAX_CACHED_DYNAMIC_KEYS = 20;

export type ToastTone = 'info' | 'success' | 'warning';

export interface ToastNotice {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface StoreDeps {
  repository?: NewsRepository;
  offlineCache?: OfflineCacheStore;
  fetcher?: typeof fetch;
  now?: () => number;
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
  searchQuery: string;
  showOnboardingOverride: boolean;
  authEnabled: boolean;
  isAuthenticated: boolean;
  authResolved: boolean;
  isLoginModalOpen: boolean;
  loginModalMessage: string | null;
  toast: ToastNotice | null;
  offlineArticlesById: Record<string, OfflineArticleRecord>;
  savingOfflineIds: string[];
  isBatchSavingOffline: boolean;

  hydrate: () => Promise<void>;
  syncFromServer: () => Promise<void>;
  setAuthStatus: (status: { authEnabled: boolean; authenticated: boolean }) => void;
  checkAuthSession: () => Promise<void>;
  openLoginModal: (message?: string) => void;
  closeLoginModal: () => void;
  login: (password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  showToast: (message: string, tone?: ToastTone) => void;
  clearToast: () => void;
  loadDefaultFeeds: (bypassCache?: boolean) => Promise<void>;
  refreshAllFeeds: () => Promise<void>;
  syncDynamicFeeds: (bypassCache?: boolean) => Promise<void>;
  enrichVisibleArticles: (articles: Article[]) => Promise<void>;
  saveArticleOffline: (
    article: Article,
    options?: { silent?: boolean }
  ) => Promise<OfflineArticleRecord | null>;
  saveArticlesOfflineBatch: (
    articles: Article[],
    options?: { silent?: boolean; maxCount?: number }
  ) => Promise<number>;
  removeOfflineArticle: (articleId: string) => Promise<void>;
  clearOfflineArticles: () => Promise<void>;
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
  setSearchQuery: (query: string) => void;

  getTopKeywords: (limit?: number) => KeywordScore[];
  getVisibleArticles: () => RankedArticle[];
  isArticleLiked: (articleId: string) => boolean;
  isArticleBookmarked: (articleId: string) => boolean;
  isArticleRead: (articleId: string) => boolean;
}

/**
 * Create a Zustand store instance orchestrating persistence, feed fetching,
 * concurrency-limited dynamic keyword search, onboarding, exclusions, auth guards, and toasts.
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
  const offlineCache: OfflineCacheStore = deps.offlineCache ?? createDefaultOfflineCache();
  const hasRealOfflineStorage = deps.offlineCache !== undefined || typeof indexedDB !== 'undefined';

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
  let pendingAuthAction: (() => void | Promise<void>) | null = null;
  let toastSeq = 0;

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

  return create<NewsStoreState>((set, get) => {
    const notify = (message: string, tone: ToastTone = 'info') => {
      toastSeq += 1;
      set({ toast: { id: toastSeq, message, tone } });
    };

    const persistOfflineStateSnapshot = () => {
      const state = get();
      void offlineCache.saveStateSnapshot({
        events: state.events,
        readArticleIds: state.readArticleIds,
        bookmarks: state.bookmarks,
        rules: state.rules,
        exclusionRules: state.exclusionRules,
        dismissedArticleIds: state.dismissedArticleIds,
        settings: state.settings,
      });
    };

    const trackAttemptedEnrichId = (articleId: string) => {
      attemptedEnrichIds.add(articleId);
      if (attemptedEnrichIds.size > MAX_ATTEMPTED_ENRICH_IDS) {
        const excess = attemptedEnrichIds.size - MAX_ATTEMPTED_ENRICH_IDS;
        let removed = 0;
        for (const oldId of attemptedEnrichIds) {
          attemptedEnrichIds.delete(oldId);
          removed += 1;
          if (removed >= excess) break;
        }
      }
    };

    const requireAuthForMutation = (
      message: string,
      retryAction?: () => void | Promise<void>
    ): boolean => {
      const state = get();
      if (state.authEnabled && !state.isAuthenticated) {
        pendingAuthAction = retryAction ?? null;
        set({
          isLoginModalOpen: true,
          loginModalMessage: message,
        });
        return false;
      }
      return true;
    };

    const runProtectedMutation = async <T>(
      fn: () => Promise<T>,
      retryAction?: () => void | Promise<void>
    ): Promise<T | undefined> => {
      try {
        return await enqueueMutation(fn);
      } catch (err) {
        if (err instanceof AuthRequiredError) {
          pendingAuthAction = retryAction ?? null;
          set({
            authEnabled: true,
            isAuthenticated: false,
            authResolved: true,
            isLoginModalOpen: true,
            loginModalMessage: '세션이 만료되었습니다. 다시 로그인해 주세요.',
          });
          return undefined;
        }
        throw err;
      }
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

          // Preserve any matched boolean expression rules on this interaction event
          // and keep their constituent terms suppressed from plain keyword boosts.
          const preservedExpressions = recordedEvent.keywords.filter((k) => isKeywordExpression(k));
          const mergedEventKeywords = mergeKeywordsWithMatchedExpressions(
            refined,
            preservedExpressions
          );
          const mergedNorm = new Set(mergedEventKeywords.map(normalizeKeyword));

          const initialNorm = new Set(recordedEvent.keywords.map(normalizeKeyword));
          const isSame =
            initialNorm.size === mergedNorm.size &&
            Array.from(mergedNorm).every((k) => initialNorm.has(k));
          if (isSame) return;

          const updated = await enqueueMutation(async () => {
            const targetExists = get().events.some((ev) => ev.id === recordedEvent.id);
            if (!targetExists) return false;

            const repo = await getRepo();
            await repo.updateEventKeywords?.(recordedEvent.id, mergedEventKeywords);

            const updateTime = now();
            set((state) => {
              const events = state.events.map((ev) =>
                ev.id === recordedEvent.id ? { ...ev, keywords: mergedEventKeywords } : ev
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
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: false,
      isLoginModalOpen: false,
      loginModalMessage: null,
      toast: null,
      offlineArticlesById: {},
      savingOfflineIds: [],
      isBatchSavingOffline: false,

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
        pendingAuthAction = null;
        set({
          isLoginModalOpen: true,
          loginModalMessage: message ?? '설정을 변경하려면 관리자 로그인이 필요합니다.',
        });
      },

      closeLoginModal() {
        pendingAuthAction = null;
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
          const actionToReplay = pendingAuthAction;
          pendingAuthAction = null;
          if (actionToReplay) {
            void actionToReplay();
          } else {
            notify('관리자 로그인되었습니다.', 'success');
          }
          return { ok: true };
        } catch {
          return { ok: false, error: '로그인 요청 중 오류가 발생했습니다.' };
        }
      },

      async logout() {
        pendingAuthAction = null;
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
        notify('로그아웃되었습니다.', 'info');
      },

      showToast(message: string, tone: ToastTone = 'info') {
        notify(message, tone);
      },

      clearToast() {
        set({ toast: null });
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
              let snapshot = await loadSnapshotFromRepo(repo);
              const cachedOfflineArticles = await offlineCache.getAllOfflineArticles();
              const offlineArticlesById: Record<string, OfflineArticleRecord> = {};
              for (const record of cachedOfflineArticles) {
                offlineArticlesById[record.articleId] = record;
              }

              const isEmptySnapshot =
                snapshot.events.length === 0 &&
                snapshot.bookmarks.length === 0 &&
                snapshot.rules.length === 0 &&
                !snapshot.settings.onboardingCompleted;

              if (isEmptySnapshot) {
                const cachedState = await offlineCache.getStateSnapshot();
                if (cachedState) {
                  snapshot = cachedState;
                }
              } else {
                void offlineCache.saveStateSnapshot(snapshot);
              }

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
                offlineArticlesById:
                  Object.keys(offlineArticlesById).length > 0
                    ? offlineArticlesById
                    : state.offlineArticlesById,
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
            void offlineCache.saveStateSnapshot(snapshot);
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
          const tasks: Promise<unknown>[] = [get().syncDynamicFeeds(false)];
          if (get().authEnabled) {
            tasks.push(get().checkAuthSession());
          }
          await Promise.all(tasks);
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
          void offlineCache.saveFeedSnapshot({
            defaultArticles: data.articles,
            dynamicArticlesByKey: get().dynamicArticlesByKey,
            sourceStatuses: data.sourceStatuses,
            savedAt: now(),
          });
        } catch (error) {
          if (requestId !== latestDefaultRequestId) {
            return;
          }
          const cachedFeed = await offlineCache.getFeedSnapshot();
          if (cachedFeed && cachedFeed.defaultArticles.length > 0) {
            set((state) => ({
              defaultArticles:
                state.defaultArticles.length > 0
                  ? state.defaultArticles
                  : cachedFeed.defaultArticles,
              dynamicArticlesByKey:
                Object.keys(state.dynamicArticlesByKey).length > 0
                  ? state.dynamicArticlesByKey
                  : cachedFeed.dynamicArticlesByKey,
              sourceStatuses: state.sourceStatuses ?? cachedFeed.sourceStatuses,
              isLoadingDefault: false,
              defaultError: null,
            }));
            notify('오프라인 캐시에서 마지막으로 저장된 피드를 불러왔습니다.', 'info');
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
          trackAttemptedEnrichId(article.id);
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
              enriched?: Record<string, ArticleEnrichPatch>;
            };
            const enrichedMap = payload?.enriched;
            if (!enrichedMap || typeof enrichedMap !== 'object') continue;
            if (Object.keys(enrichedMap).length === 0) continue;

            set((state) => {
              const defaultArticles = state.defaultArticles.map((item) =>
                applyArticleEnrichPatch(item, enrichedMap)
              );
              const dynamicArticlesByKey: NewsStoreState['dynamicArticlesByKey'] = {};
              for (const [key, entry] of Object.entries(state.dynamicArticlesByKey)) {
                dynamicArticlesByKey[key] = {
                  ...entry,
                  articles: entry.articles.map((item) =>
                    applyArticleEnrichPatch(item, enrichedMap)
                  ),
                };
              }
              return { defaultArticles, dynamicArticlesByKey };
            });
          } catch {
            // Non-fatal progressive enrichment error; keep RSS article data as-is.
          }
        }
      },

      async saveArticleOffline(article: Article, options?: { silent?: boolean }) {
        const existing = get().offlineArticlesById[article.id];
        if (existing && !existing.fallbackOnly) {
          return existing;
        }
        if (get().savingOfflineIds.includes(article.id)) {
          return existing ?? null;
        }

        set((state) => ({
          savingOfflineIds: state.savingOfflineIds.includes(article.id)
            ? state.savingOfflineIds
            : [...state.savingOfflineIds, article.id],
        }));

        try {
          let paragraphs: string[] = article.summary.trim() ? [article.summary.trim()] : [];
          let byline: string | undefined;
          let imageUrl: string | undefined = article.imageUrl;
          let fallbackOnly = true;

          const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
          if (isOnline) {
            try {
              const res = await fetcher('/api/articles/reader', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  articles: [
                    {
                      id: article.id,
                      url: article.url,
                      title: article.title,
                      summary: article.summary,
                      imageUrl: article.imageUrl,
                    },
                  ],
                }),
              });
              if (res.ok) {
                const payload = (await res.json()) as {
                  contents?: Record<
                    string,
                    {
                      paragraphs?: string[];
                      byline?: string;
                      imageUrl?: string;
                      fallbackOnly?: boolean;
                    }
                  >;
                };
                const extracted = payload.contents?.[article.id];
                if (extracted && Array.isArray(extracted.paragraphs)) {
                  if (extracted.paragraphs.length > 0) {
                    paragraphs = extracted.paragraphs;
                  }
                  byline = extracted.byline;
                  imageUrl = extracted.imageUrl ?? imageUrl;
                  fallbackOnly = Boolean(extracted.fallbackOnly);
                }
              }
            } catch {
              // Fall back to saving summary snapshot locally.
            }
          }

          const record: OfflineArticleRecord = {
            articleId: article.id,
            article: {
              ...article,
              keywords: [...article.keywords],
              ...(imageUrl ? { imageUrl } : {}),
            },
            paragraphs,
            ...(byline ? { byline } : {}),
            ...(imageUrl ? { imageUrl } : {}),
            fallbackOnly,
            savedAt: now(),
          };

          await offlineCache.saveOfflineArticles([record]);
          set((state) => ({
            offlineArticlesById: {
              ...state.offlineArticlesById,
              [record.articleId]: record,
            },
          }));
          if (!options?.silent) {
            notify(
              fallbackOnly
                ? '기사 요약을 오프라인 저장함에 보관했습니다.'
                : '기사 본문을 오프라인 저장함에 보관했습니다.',
              'success'
            );
          }
          return record;
        } finally {
          set((state) => ({
            savingOfflineIds: state.savingOfflineIds.filter((id) => id !== article.id),
          }));
        }
      },

      async saveArticlesOfflineBatch(
        articles: Article[],
        options?: { silent?: boolean; maxCount?: number }
      ) {
        if (get().isBatchSavingOffline) return 0;
        const maxCount = Math.min(10, Math.max(1, options?.maxCount ?? 10));
        const existingMap = get().offlineArticlesById;
        const targets = articles
          .filter((a) => !existingMap[a.id] || existingMap[a.id].fallbackOnly)
          .slice(0, maxCount);

        if (targets.length === 0) {
          if (!options?.silent) {
            notify('표시된 기사가 이미 오프라인에 저장되어 있습니다.', 'info');
          }
          return 0;
        }

        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (!isOnline) {
          if (!options?.silent) {
            notify('오프라인 상태에서는 새 기사를 저장할 수 없습니다.', 'warning');
          }
          return 0;
        }

        set({ isBatchSavingOffline: true });
        try {
          const res = await fetcher('/api/articles/reader', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              articles: targets.map((a) => ({
                id: a.id,
                url: a.url,
                title: a.title,
                summary: a.summary,
                imageUrl: a.imageUrl,
              })),
            }),
          });
          if (!res.ok) {
            if (!options?.silent) {
              notify('오프라인 저장 요청에 실패했습니다.', 'warning');
            }
            return 0;
          }

          const payload = (await res.json()) as {
            contents?: Record<
              string,
              {
                paragraphs?: string[];
                byline?: string;
                imageUrl?: string;
                fallbackOnly?: boolean;
              }
            >;
          };
          const contents = payload.contents ?? {};
          const savedAt = now();
          const records: OfflineArticleRecord[] = [];

          for (const article of targets) {
            const extracted = contents[article.id];
            const fallbackSummary = article.summary.trim() ? [article.summary.trim()] : [];
            const paragraphs =
              extracted && Array.isArray(extracted.paragraphs) && extracted.paragraphs.length > 0
                ? extracted.paragraphs
                : fallbackSummary;
            const imageUrl = extracted?.imageUrl ?? article.imageUrl;
            records.push({
              articleId: article.id,
              article: {
                ...article,
                keywords: [...article.keywords],
                ...(imageUrl ? { imageUrl } : {}),
              },
              paragraphs,
              ...(extracted?.byline ? { byline: extracted.byline } : {}),
              ...(imageUrl ? { imageUrl } : {}),
              fallbackOnly: extracted ? Boolean(extracted.fallbackOnly) : true,
              savedAt,
            });
          }

          await offlineCache.saveOfflineArticles(records);
          set((state) => {
            const nextMap = { ...state.offlineArticlesById };
            for (const rec of records) {
              nextMap[rec.articleId] = rec;
            }
            return { offlineArticlesById: nextMap };
          });

          if (!options?.silent) {
            notify(`기사 ${records.length}건을 오프라인 저장함에 보관했습니다.`, 'success');
          }
          return records.length;
        } catch {
          if (!options?.silent) {
            notify('오프라인 저장 중 네트워크 오류가 발생했습니다.', 'warning');
          }
          return 0;
        } finally {
          set({ isBatchSavingOffline: false });
        }
      },

      async removeOfflineArticle(articleId: string) {
        await offlineCache.removeOfflineArticle(articleId);
        set((state) => {
          if (!state.offlineArticlesById[articleId]) return state;
          const next = { ...state.offlineArticlesById };
          delete next[articleId];
          return { offlineArticlesById: next };
        });
        notify('오프라인 저장함에서 삭제했습니다.', 'info');
      },

      async clearOfflineArticles() {
        await offlineCache.clearOfflineArticles();
        set({ offlineArticlesById: {} });
        notify('오프라인 저장함을 비웠습니다.', 'info');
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

        let fetchedAny = false;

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
              fetchedAny = true;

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

        // Prune stale dynamic search buckets so long-running sessions & IndexedDB snapshots stay bounded.
        const activeKeySet = new Set(specs.map((s) => s.queryKey));
        const currentDynamic = get().dynamicArticlesByKey;
        const dynamicEntries = Object.entries(currentDynamic);
        if (dynamicEntries.length > MAX_CACHED_DYNAMIC_KEYS) {
          const keptEntries = dynamicEntries
            .sort(([kA, vA], [kB, vB]) => {
              const activeDiff = Number(activeKeySet.has(kB)) - Number(activeKeySet.has(kA));
              if (activeDiff !== 0) return activeDiff;
              return vB.fetchedAt - vA.fetchedAt;
            })
            .slice(0, MAX_CACHED_DYNAMIC_KEYS);
          set({ dynamicArticlesByKey: Object.fromEntries(keptEntries) });
        }

        if (fetchedAny) {
          const latest = get();
          void offlineCache.saveFeedSnapshot({
            defaultArticles: latest.defaultArticles,
            dynamicArticlesByKey: latest.dynamicArticlesByKey,
            sourceStatuses: latest.sourceStatuses,
            savedAt: now(),
          });
        }
      },

      async completeOnboarding(rawKeywords: string[]) {
        if (
          !requireAuthForMutation('관심 키워드를 저장하려면 로그인이 필요합니다.', () =>
            get().completeOnboarding(rawKeywords)
          )
        ) {
          return;
        }
        const validKeywords: Array<{ normalized: string; displayLabel: string }> = [];
        const seen = new Set<string>();

        for (const raw of rawKeywords) {
          const displayLabel = raw.trim();
          const parsed = parseKeywordExpression(displayLabel);
          const normalized = normalizeKeyword(displayLabel);
          if (!parsed.valid || !normalized || seen.has(normalized)) {
            continue;
          }
          seen.add(normalized);
          validKeywords.push({ normalized, displayLabel });
          if (validKeywords.length >= MAX_ONBOARDING_KEYWORDS) {
            break;
          }
        }

        const completed = await runProtectedMutation(
          async () => {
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
            return true;
          },
          () => get().completeOnboarding(rawKeywords)
        );

        if (completed) {
          await get().syncDynamicFeeds(false);
        }
      },

      reopenOnboarding() {
        if (
          !requireAuthForMutation('초기 키워드 설정을 열려면 로그인이 필요합니다.', () =>
            get().reopenOnboarding()
          )
        ) {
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
        const clickResult = await enqueueMutation(async () => {
          const timestamp = now();
          const currentState = get();
          const alreadyRead =
            currentState.readArticleIds.includes(article.id) ||
            currentState.events.some(
              (event) => event.type === 'click' && event.articleId === article.id
            );
          if (alreadyRead) {
            return { event: null as InteractionEvent | null, serverDuplicate: false };
          }

          const event: InteractionEvent = {
            id: createId('ev', timestamp),
            articleId: article.id,
            keywords: resolveArticleKeywords(article, currentState.keywordScores),
            weight: EVENT_WEIGHTS.click,
            type: 'click',
            timestamp,
          };

          const repo = await getRepo();
          let added: boolean | void;
          try {
            added = await repo.addEvent(event);
          } catch (err) {
            if (err instanceof AuthRequiredError) {
              set({ authEnabled: true, isAuthenticated: false, authResolved: true });
              return { event: null, serverDuplicate: false };
            }
            throw err;
          }

          if (added === false) {
            // Another browser/device already read this article on the server.
            set((state) => ({
              readArticleIds: state.readArticleIds.includes(article.id)
                ? state.readArticleIds
                : [article.id, ...state.readArticleIds],
            }));
            persistOfflineStateSnapshot();
            return { event: null, serverDuplicate: true };
          }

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
          persistOfflineStateSnapshot();
          return { event, serverDuplicate: false };
        });

        if (clickResult.serverDuplicate) {
          void get().syncFromServer();
          return;
        }

        if (clickResult.event) {
          refineEventKeywordsInBackground(article, clickResult.event);
          await get().syncDynamicFeeds(false);
        }
      },

      async toggleLike(article: Article) {
        if (
          !requireAuthForMutation('좋아요를 저장하려면 로그인이 필요합니다.', () =>
            get().toggleLike(article)
          )
        ) {
          return;
        }
        const result = await runProtectedMutation(
          async () => {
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
              notify('좋아요를 취소했습니다.', 'info');
              return { event: null as InteractionEvent | null, serverDuplicate: false };
            }

            const event: InteractionEvent = {
              id: createId('ev', timestamp),
              articleId: article.id,
              keywords: resolveArticleKeywords(article, get().keywordScores),
              weight: EVENT_WEIGHTS.like,
              type: 'like',
              timestamp,
            };
            const added = await repo.addEvent(event);
            if (added === false) {
              return { event: null, serverDuplicate: true };
            }

            set((state) => {
              const events = [...state.events, event];
              return {
                events,
                ...computeAffinityState(events, state.rules, state.settings, timestamp),
              };
            });
            notify('좋아요가 반영되었습니다.', 'success');
            return { event, serverDuplicate: false };
          },
          () => get().toggleLike(article)
        );

        if (result?.serverDuplicate) {
          void get().syncFromServer();
          return;
        }

        if (result?.event) {
          refineEventKeywordsInBackground(article, result.event);
          if (hasRealOfflineStorage) {
            void get().saveArticleOffline(article, { silent: true });
          }
          await get().syncDynamicFeeds(false);
        }
      },

      async toggleBookmark(article: Article) {
        if (
          !requireAuthForMutation('북마크를 저장하려면 로그인이 필요합니다.', () =>
            get().toggleBookmark(article)
          )
        ) {
          return;
        }
        const result = await runProtectedMutation(
          async () => {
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
              notify('북마크에서 제거했습니다.', 'info');
              return { event: null as InteractionEvent | null, serverDuplicate: false };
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
              keywords: resolveArticleKeywords(article, get().keywordScores),
              weight: EVENT_WEIGHTS.bookmark,
              type: 'bookmark',
              timestamp,
            };

            const [, added] = await Promise.all([
              repo.saveBookmark(bookmark),
              repo.addEvent(event),
            ]);

            if (added === false) {
              set((state) => ({
                bookmarks: [
                  bookmark,
                  ...state.bookmarks.filter((item) => item.articleId !== article.id),
                ].sort((a, b) => b.bookmarkedAt - a.bookmarkedAt),
              }));
              persistOfflineStateSnapshot();
              return { event: null, serverDuplicate: true };
            }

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
            notify('북마크에 저장했습니다.', 'success');
            persistOfflineStateSnapshot();
            return { event, serverDuplicate: false };
          },
          () => get().toggleBookmark(article)
        );

        if (result?.serverDuplicate) {
          void get().syncFromServer();
          return;
        }

        if (result?.event) {
          refineEventKeywordsInBackground(article, result.event);
          if (hasRealOfflineStorage) {
            void get().saveArticleOffline(article, { silent: true });
          }
          await get().syncDynamicFeeds(false);
        }
      },

      async dismissArticle(article: Article, quickExclusion?: QuickExclusionInput) {
        if (
          !requireAuthForMutation('기사 숨김 및 제외 규칙을 적용하려면 로그인이 필요합니다.', () =>
            get().dismissArticle(article, quickExclusion)
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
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

            const writes: Promise<unknown>[] = [repo.addDismissedArticleId(article.id)];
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
            notify(
              rule
                ? `"${rule.excludePhrase}" 제외 규칙이 적용되었습니다.`
                : '기사를 피드에서 숨겼습니다.',
              'info'
            );
          },
          () => get().dismissArticle(article, quickExclusion)
        );
      },

      async addManualKeyword(rawKeyword: string) {
        if (
          !requireAuthForMutation('관심 키워드를 추가하려면 로그인이 필요합니다.', () =>
            get().addManualKeyword(rawKeyword)
          )
        ) {
          return;
        }
        const displayLabel = rawKeyword.trim();
        const parsed = parseKeywordExpression(displayLabel);
        const normalized = normalizeKeyword(displayLabel);
        if (!parsed.valid || !normalized) {
          if (parsed.isExpression && parsed.error) {
            notify(parsed.error, 'warning');
          }
          return;
        }

        const added = await runProtectedMutation(
          async () => {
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
            notify(`"${displayLabel}" 키워드를 추가했습니다.`, 'success');
            persistOfflineStateSnapshot();
            return true;
          },
          () => get().addManualKeyword(rawKeyword)
        );

        if (added) {
          await get().syncDynamicFeeds(false);
        }
      },

      async renameKeyword(oldKeyword: string, newDisplayLabel: string) {
        if (
          !requireAuthForMutation('키워드를 수정하려면 로그인이 필요합니다.', () =>
            get().renameKeyword(oldKeyword, newDisplayLabel)
          )
        ) {
          return;
        }
        const oldNorm = normalizeKeyword(oldKeyword);
        const newTrimmed = newDisplayLabel.trim();
        const parsedNew = parseKeywordExpression(newTrimmed);
        const newNorm = normalizeKeyword(newTrimmed);
        if (!oldNorm || !newNorm || (parsedNew.isExpression && !parsedNew.valid)) {
          if (parsedNew.isExpression && parsedNew.error) {
            notify(parsedNew.error, 'warning');
          }
          return;
        }

        const renamed = await runProtectedMutation(
          async () => {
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
            notify(`키워드를 "${newTrimmed}"(으)로 변경했습니다.`, 'success');
            return true;
          },
          () => get().renameKeyword(oldKeyword, newDisplayLabel)
        );

        if (renamed) {
          await get().syncDynamicFeeds(false);
        }
      },

      async deleteKeyword(keyword: string) {
        if (
          !requireAuthForMutation('키워드를 삭제하려면 로그인이 필요합니다.', () =>
            get().deleteKeyword(keyword)
          )
        ) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        const deleted = await runProtectedMutation(
          async () => {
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
            notify('키워드를 삭제했습니다.', 'info');
            return true;
          },
          () => get().deleteKeyword(keyword)
        );

        if (deleted) {
          await get().syncDynamicFeeds(false);
        }
      },

      async adjustKeywordBoost(keyword: string, displayLabel: string, weightDelta: number) {
        if (
          !requireAuthForMutation('키워드 점수를 조정하려면 로그인이 필요합니다.', () =>
            get().adjustKeywordBoost(keyword, displayLabel, weightDelta)
          )
        ) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm || !Number.isFinite(weightDelta) || weightDelta === 0) {
          return;
        }

        const adjusted = await runProtectedMutation(
          async () => {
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
            return true;
          },
          () => get().adjustKeywordBoost(keyword, displayLabel, weightDelta)
        );

        if (adjusted) {
          await get().syncDynamicFeeds(false);
        }
      },

      async togglePinKeyword(keyword: string, displayLabel: string) {
        if (
          !requireAuthForMutation('키워드 고정 설정을 변경하려면 로그인이 필요합니다.', () =>
            get().togglePinKeyword(keyword, displayLabel)
          )
        ) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        const shouldSync = await runProtectedMutation(
          async () => {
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
              notify(`"${displayLabel}" 고정을 해제했습니다.`, 'info');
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
            notify(`"${rule.displayLabel}" 키워드를 상단 고정했습니다.`, 'success');
            return true;
          },
          () => get().togglePinKeyword(keyword, displayLabel)
        );

        if (shouldSync) {
          await get().syncDynamicFeeds(false);
        }
      },

      async muteKeyword(keyword: string, displayLabel?: string) {
        if (
          !requireAuthForMutation('키워드를 숨기려면 로그인이 필요합니다.', () =>
            get().muteKeyword(keyword, displayLabel)
          )
        ) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        await runProtectedMutation(
          async () => {
            const existing = get().rules.find((rule) => normalizeKeyword(rule.keyword) === norm);
            const timestamp = now();
            const rule: KeywordRule = {
              keyword: norm,
              displayLabel:
                displayLabel?.trim() || existing?.displayLabel || keyword.trim() || norm,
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
            notify(`"${rule.displayLabel}" 키워드를 숨겼습니다.`, 'info');
          },
          () => get().muteKeyword(keyword, displayLabel)
        );
      },

      async unmuteKeyword(keyword: string) {
        if (
          !requireAuthForMutation('숨긴 키워드를 복원하려면 로그인이 필요합니다.', () =>
            get().unmuteKeyword(keyword)
          )
        ) {
          return;
        }
        const norm = normalizeKeyword(keyword);
        if (!norm) {
          return;
        }

        const shouldSync = await runProtectedMutation(
          async () => {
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
            notify(`"${existing.displayLabel}" 키워드를 복원했습니다.`, 'success');
            return true;
          },
          () => get().unmuteKeyword(keyword)
        );

        if (shouldSync) {
          await get().syncDynamicFeeds(false);
        }
      },

      async setHalfLifeDays(days: number) {
        if (
          !requireAuthForMutation('반감기 설정을 변경하려면 로그인이 필요합니다.', () =>
            get().setHalfLifeDays(days)
          )
        ) {
          return;
        }
        const updated = await runProtectedMutation(
          async () => {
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
            return true;
          },
          () => get().setHalfLifeDays(days)
        );

        if (updated) {
          await get().syncDynamicFeeds(false);
        }
      },

      async setColorTheme(colorTheme: ColorThemeId) {
        if (!isValidColorTheme(colorTheme)) return;
        if (
          !requireAuthForMutation('컬러 테마를 변경하려면 로그인이 필요합니다.', () =>
            get().setColorTheme(colorTheme)
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
            const repo = await getRepo();
            const nextSettings: UserSettings = {
              ...get().settings,
              colorTheme,
            };
            await repo.saveSettings(nextSettings);
            applyThemeToDocument(nextSettings.colorTheme, nextSettings.themeMode);
            set({ settings: nextSettings });
            const label =
              COLOR_THEME_OPTIONS.find((item) => item.id === colorTheme)?.name ?? colorTheme;
            notify(`${label} 테마가 적용되었습니다.`, 'success');
          },
          () => get().setColorTheme(colorTheme)
        );
      },

      async setThemeMode(themeMode: ThemeMode) {
        if (!isValidThemeMode(themeMode)) return;
        if (
          !requireAuthForMutation('외관 모드를 변경하려면 로그인이 필요합니다.', () =>
            get().setThemeMode(themeMode)
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
            const repo = await getRepo();
            const nextSettings: UserSettings = {
              ...get().settings,
              themeMode,
            };
            await repo.saveSettings(nextSettings);
            applyThemeToDocument(nextSettings.colorTheme, nextSettings.themeMode);
            set({ settings: nextSettings });
            const modeLabel =
              themeMode === 'dark'
                ? '다크 모드'
                : themeMode === 'light'
                  ? '라이트 모드'
                  : '시스템 설정';
            notify(`${modeLabel}가 적용되었습니다.`, 'success');
          },
          () => get().setThemeMode(themeMode)
        );
      },

      async resetHistory() {
        if (
          !requireAuthForMutation('관심 기록을 초기화하려면 로그인이 필요합니다.', () =>
            get().resetHistory()
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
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
            notify('관심 기록이 초기화되었습니다.', 'info');
          },
          () => get().resetHistory()
        );
      },

      async addExclusionRule(input: QuickExclusionInput) {
        if (
          !requireAuthForMutation('제외 규칙을 추가하려면 로그인이 필요합니다.', () =>
            get().addExclusionRule(input)
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
            const rule = buildExclusionRule(input, now());
            if (!rule) {
              return;
            }

            const repo = await getRepo();
            await repo.addExclusionRule(rule);

            set((state) => ({
              exclusionRules: [rule, ...state.exclusionRules],
            }));
            notify(`"${rule.excludePhrase}" 제외 규칙을 추가했습니다.`, 'success');
          },
          () => get().addExclusionRule(input)
        );
      },

      async deleteExclusionRule(id: string) {
        if (
          !requireAuthForMutation('제외 규칙을 삭제하려면 로그인이 필요합니다.', () =>
            get().deleteExclusionRule(id)
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
            const repo = await getRepo();
            await repo.deleteExclusionRule(id);

            set((state) => ({
              exclusionRules: state.exclusionRules.filter((rule) => rule.id !== id),
            }));
            notify('제외 규칙을 삭제했습니다.', 'info');
          },
          () => get().deleteExclusionRule(id)
        );
      },

      async clearDismissedArticles() {
        if (
          !requireAuthForMutation('숨긴 기사를 초기화하려면 로그인이 필요합니다.', () =>
            get().clearDismissedArticles()
          )
        ) {
          return;
        }
        await runProtectedMutation(
          async () => {
            const repo = await getRepo();
            await repo.clearDismissedArticleIds();
            set({ dismissedArticleIds: [] });
            notify('숨긴 기사를 모두 복원했습니다.', 'success');
          },
          () => get().clearDismissedArticles()
        );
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

      setSearchQuery(query: string) {
        set({ searchQuery: query });
      },

      getTopKeywords(limit = 30) {
        return get().keywordScores.slice(0, limit);
      },

      getVisibleArticles() {
        const {
          selectedCategory,
          selectedLanguage,
          activeKeywordFilter,
          searchQuery,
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
                matchesKeywordFilter(article, activeKeywordFilter) &&
                matchesSearchQuery(article, searchQuery)
            );
        }

        if (selectedCategory === 'offline') {
          return Object.values(get().offlineArticlesById)
            .sort((a, b) => b.savedAt - a.savedAt)
            .map((record): RankedArticle => ({
              ...record.article,
              matchedKeywords: [],
              interestScore: 0,
              freshnessScore: 0,
              finalScore: 0,
            }))
            .filter(
              (article) =>
                matchesLanguage(article, selectedLanguage) &&
                matchesKeywordFilter(article, activeKeywordFilter) &&
                matchesSearchQuery(article, searchQuery)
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
          return (
            matchesKeywordFilter(article, activeKeywordFilter) &&
            matchesSearchQuery(article, searchQuery)
          );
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
