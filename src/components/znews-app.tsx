'use client';

import { ErrorBoundary } from '@zebra/core/client';
import { AlertTriangle, ArrowUp, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { AuthUser } from '@/domain/auth';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import type {
  Article,
  BookmarkedArticle,
  FeedLanguageFilter,
  FeedSortOrder,
  OfflineArticleRecord,
  RankedArticle,
} from '@/domain/types';
import { useOnlineStatus, usePwaInstallPrompt } from '@/hooks/use-online-status';
import { computeRankedFeed, selectVisibleArticles } from '@/store/feed-selectors';
import { type QuickExclusionInput, useNewsStore } from '@/store/use-news-store';
import { FeedList } from './feed-list';
import { HeaderBar } from './header-bar';
import { InterestPanel } from './interest-panel';
import { MobileInterestDrawer } from './mobile-interest-drawer';
import { OfflineReaderModal } from './offline-reader-modal';
import { OnboardingModal } from './onboarding-modal';
import { StoreToastBanner } from './toast-banner';

const EMPTY_BOOKMARKS: BookmarkedArticle[] = [];
const EMPTY_OFFLINE_MAP: Record<string, OfflineArticleRecord> = {};
const EMPTY_RANKED_FEED = {
  ranked: [] as RankedArticle[],
  activeOriginKeywords: new Set<string>(),
};

export interface ZNewsAppProps {
  initialSortOrder?: FeedSortOrder;
  initialLanguage?: FeedLanguageFilter;
  initialUser?: AuthUser | null;
}

export function ZNewsApp({ initialSortOrder, initialLanguage, initialUser }: ZNewsAppProps = {}) {
  const isHydrated = useNewsStore((s) => s.isHydrated);
  const events = useNewsStore((s) => s.events);
  const readArticleIds = useNewsStore((s) => s.readArticleIds);
  const bookmarks = useNewsStore((s) => s.bookmarks);
  const rules = useNewsStore((s) => s.rules);
  const exclusionRules = useNewsStore((s) => s.exclusionRules);
  const dismissedArticleIds = useNewsStore((s) => s.dismissedArticleIds);
  const settings = useNewsStore((s) => s.settings);
  const keywordScores = useNewsStore((s) => s.keywordScores);
  const negativeAffinities = useNewsStore((s) => s.negativeAffinities);
  const defaultArticles = useNewsStore((s) => s.defaultArticles);
  const dynamicArticlesByKey = useNewsStore((s) => s.dynamicArticlesByKey);
  const sourceStatuses = useNewsStore((s) => s.sourceStatuses);
  const isLoadingDefault = useNewsStore((s) => s.isLoadingDefault);
  const defaultError = useNewsStore((s) => s.defaultError);
  const activeDynamicQueries = useNewsStore((s) => s.activeDynamicQueries);
  const selectedCategory = useNewsStore((s) => s.selectedCategory);
  const selectedLanguage = useNewsStore((s) => s.selectedLanguage);
  const selectedSortOrder = useNewsStore((s) => s.selectedSortOrder);
  const activeKeywordFilter = useNewsStore((s) => s.activeKeywordFilter);
  const searchQuery = useNewsStore((s) => s.searchQuery);
  const showOnboardingOverride = useNewsStore((s) => s.showOnboardingOverride);
  const currentUser = useNewsStore((s) => s.currentUser);
  const authResolved = useNewsStore((s) => s.authResolved);
  const sessionExpired = useNewsStore((s) => s.sessionExpired);
  const offlineArticlesById = useNewsStore((s) => s.offlineArticlesById);
  const savingOfflineIds = useNewsStore((s) => s.savingOfflineIds);
  const isBatchSavingOffline = useNewsStore((s) => s.isBatchSavingOffline);

  const hydrate = useNewsStore((s) => s.hydrate);
  const syncFromServer = useNewsStore((s) => s.syncFromServer);
  const setCurrentUser = useNewsStore((s) => s.setCurrentUser);
  const logout = useNewsStore((s) => s.logout);
  const refreshAllFeeds = useNewsStore((s) => s.refreshAllFeeds);
  const enrichVisibleArticles = useNewsStore((s) => s.enrichVisibleArticles);
  const saveArticleOffline = useNewsStore((s) => s.saveArticleOffline);
  const saveArticlesOfflineBatch = useNewsStore((s) => s.saveArticlesOfflineBatch);
  const removeOfflineArticle = useNewsStore((s) => s.removeOfflineArticle);
  const completeOnboarding = useNewsStore((s) => s.completeOnboarding);
  const reopenOnboarding = useNewsStore((s) => s.reopenOnboarding);
  const closeOnboarding = useNewsStore((s) => s.closeOnboarding);
  const recordArticleClick = useNewsStore((s) => s.recordArticleClick);
  const toggleLike = useNewsStore((s) => s.toggleLike);
  const toggleBookmark = useNewsStore((s) => s.toggleBookmark);
  const dismissArticle = useNewsStore((s) => s.dismissArticle);
  const addManualKeyword = useNewsStore((s) => s.addManualKeyword);
  const togglePinKeyword = useNewsStore((s) => s.togglePinKeyword);
  const muteKeyword = useNewsStore((s) => s.muteKeyword);
  const unmuteKeyword = useNewsStore((s) => s.unmuteKeyword);
  const setHalfLifeDays = useNewsStore((s) => s.setHalfLifeDays);
  const setThemeMode = useNewsStore((s) => s.setThemeMode);
  const resetHistory = useNewsStore((s) => s.resetHistory);
  const setSelectedCategory = useNewsStore((s) => s.setSelectedCategory);
  const setSelectedLanguage = useNewsStore((s) => s.setSelectedLanguage);
  const setSelectedSortOrder = useNewsStore((s) => s.setSelectedSortOrder);
  const setActiveKeywordFilter = useNewsStore((s) => s.setActiveKeywordFilter);
  const setSearchQuery = useNewsStore((s) => s.setSearchQuery);

  const isOnline = useOnlineStatus();
  const { canInstall: canInstallPwa, promptInstall } = usePwaInstallPrompt();
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [readerArticle, setReaderArticle] = useState<Article | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [passwordBannerDismissed, setPasswordBannerDismissed] = useState(false);
  const lastSyncAtRef = useRef(0);
  const wasOfflineRef = useRef(false);
  const hasAutoPrefetchedRef = useRef(false);

  // Show a subtle floating scroll-to-top button after deep scrolling on mobile web/PWA
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        setShowScrollTop(window.scrollY > 560);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (initialUser !== undefined) {
      setCurrentUser(initialUser);
    }
  }, [initialUser, setCurrentUser]);

  useEffect(() => {
    if (sessionExpired && typeof window !== 'undefined') {
      // Full navigation ensures RSC cache and client state reset cleanly after session expiry.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/login?expired=1');
    }
  }, [sessionExpired]);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      return;
    }
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      void syncFromServer();
      void refreshAllFeeds();
    }
  }, [isOnline, syncFromServer, refreshAllFeeds]);

  useEffect(() => {
    if (
      hasAutoPrefetchedRef.current ||
      !isOnline ||
      !isHydrated ||
      defaultArticles.length === 0 ||
      typeof indexedDB === 'undefined'
    ) {
      return;
    }
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (connection?.saveData) {
      return;
    }
    hasAutoPrefetchedRef.current = true;
    void saveArticlesOfflineBatch(defaultArticles, { silent: true, maxCount: 6 });
  }, [isOnline, isHydrated, defaultArticles, saveArticlesOfflineBatch]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const nowMs = Date.now();
      if (nowMs - lastSyncAtRef.current < 5_000) return;
      lastSyncAtRef.current = nowMs;
      void syncFromServer();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [syncFromServer]);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const isUtilityView = selectedCategory === 'bookmarks' || selectedCategory === 'offline';

  // Stage 1: Heavy feed ranking & deduplication — skips utility tabs and ignores search/sort/offline changes.
  const rankedFeed = useMemo(() => {
    if (isUtilityView) return EMPTY_RANKED_FEED;
    return computeRankedFeed({
      defaultArticles,
      dynamicArticlesByKey,
      keywordScores,
      settings,
      selectedLanguage,
      exclusionRules,
      dismissedArticleIds,
      negativeAffinities,
    });
  }, [
    isUtilityView,
    defaultArticles,
    dynamicArticlesByKey,
    keywordScores,
    settings,
    selectedLanguage,
    exclusionRules,
    dismissedArticleIds,
    negativeAffinities,
  ]);

  const activeBookmarks = selectedCategory === 'bookmarks' ? bookmarks : EMPTY_BOOKMARKS;
  const activeOfflineMap = selectedCategory === 'offline' ? offlineArticlesById : EMPTY_OFFLINE_MAP;

  // Stage 2: Fast O(N) category/language/keyword/search filtering + optional latest sort.
  const visibleArticles = useMemo(
    () =>
      selectVisibleArticles({
        rankedFeed,
        bookmarks: activeBookmarks,
        offlineArticlesById: activeOfflineMap,
        selectedCategory,
        selectedLanguage,
        selectedSortOrder,
        activeKeywordFilter,
        searchQuery: deferredSearchQuery,
      }),
    [
      rankedFeed,
      activeBookmarks,
      activeOfflineMap,
      selectedCategory,
      selectedLanguage,
      selectedSortOrder,
      activeKeywordFilter,
      deferredSearchQuery,
    ]
  );

  const likedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const event of events) {
      if (event.type === 'like') ids.add(event.articleId);
    }
    return ids;
  }, [events]);

  const readIds = useMemo(() => {
    const ids = new Set<string>(readArticleIds);
    for (const event of events) {
      if (event.type === 'click') ids.add(event.articleId);
    }
    return ids;
  }, [events, readArticleIds]);

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((item) => item.articleId)),
    [bookmarks]
  );

  const savingOfflineIdSet = useMemo(() => new Set(savingOfflineIds), [savingOfflineIds]);
  const offlineCount = useMemo(
    () => Object.keys(offlineArticlesById).length,
    [offlineArticlesById]
  );

  const handleOpenOfflineReader = useCallback(
    (article: Article) => {
      setReaderArticle(article);
      if (isOnline && !offlineArticlesById[article.id]) {
        void saveArticleOffline(article, { silent: true });
      }
    },
    [isOnline, offlineArticlesById, saveArticleOffline]
  );

  const mutedRules = useMemo(() => rules.filter((rule) => rule.status === 'muted'), [rules]);

  const effectiveUser = authResolved ? currentUser : (initialUser ?? currentUser);
  const isOnboardingOpen = isHydrated && (!settings.onboardingCompleted || showOnboardingOverride);

  const handleOnboardingDismiss = useCallback(async () => {
    if (settings.onboardingCompleted) {
      closeOnboarding();
      return;
    }
    await completeOnboarding([]);
  }, [settings.onboardingCompleted, closeOnboarding, completeOnboarding]);

  const handleKeywordClick = useCallback(
    (keyword: string) => {
      const normalized = normalizeKeyword(keyword);
      if (activeKeywordFilter && normalizeKeyword(activeKeywordFilter) === normalized) {
        setActiveKeywordFilter(null);
      } else {
        setActiveKeywordFilter(keyword);
      }
    },
    [activeKeywordFilter, setActiveKeywordFilter]
  );

  const handleClearKeywordFilter = useCallback(
    () => setActiveKeywordFilter(null),
    [setActiveKeywordFilter]
  );
  const handleRefresh = useCallback(() => {
    void refreshAllFeeds();
  }, [refreshAllFeeds]);
  const handleArticleClick = useCallback(
    (article: RankedArticle) => {
      void recordArticleClick(article);
    },
    [recordArticleClick]
  );
  const handleToggleLike = useCallback(
    (article: RankedArticle) => {
      void toggleLike(article);
    },
    [toggleLike]
  );
  const handleToggleBookmark = useCallback(
    (article: RankedArticle) => {
      void toggleBookmark(article);
    },
    [toggleBookmark]
  );
  const handleDismissArticle = useCallback(
    (article: RankedArticle, quickExclusion?: QuickExclusionInput) => {
      void dismissArticle(article, quickExclusion);
    },
    [dismissArticle]
  );
  const handleSaveOffline = useCallback(
    (article: Article) => {
      void saveArticleOffline(article);
    },
    [saveArticleOffline]
  );
  const handleBatchSaveOffline = useCallback(
    (articles: Article[]) => {
      void saveArticlesOfflineBatch(articles);
    },
    [saveArticlesOfflineBatch]
  );
  const handleRemoveOffline = useCallback(
    (articleId: string) => {
      void removeOfflineArticle(articleId);
    },
    [removeOfflineArticle]
  );
  const handleEnrichArticles = useCallback(
    (articles: Parameters<typeof enrichVisibleArticles>[0]) => {
      void enrichVisibleArticles(articles);
    },
    [enrichVisibleArticles]
  );
  const handleOpenMobileInterests = useCallback(() => setIsMobileDrawerOpen(true), []);
  const handleCloseMobileDrawer = useCallback(() => setIsMobileDrawerOpen(false), []);
  const handleReopenOnboardingFromPanel = useCallback(() => {
    setIsMobileDrawerOpen(false);
    reopenOnboarding();
  }, [reopenOnboarding]);
  const handleLogout = useCallback(() => {
    void logout().then(() => {
      if (typeof window !== 'undefined') {
        // Full navigation ensures RSC cache and client state reset cleanly after logout.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign('/login');
      }
    });
  }, [logout]);
  const handleInstallPwa = useCallback(() => {
    void promptInstall();
  }, [promptInstall]);
  const handleCloseReader = useCallback(() => setReaderArticle(null), []);

  const effectiveLanguage = isHydrated ? selectedLanguage : (initialLanguage ?? selectedLanguage);
  const effectiveSortOrder = isHydrated
    ? selectedSortOrder
    : (initialSortOrder ?? selectedSortOrder);

  const sharedPanelProps = useMemo(
    () => ({
      keywordScores,
      mutedRules,
      settings,
      selectedLanguage: effectiveLanguage,
      activeKeywordFilter,
      eventsCount: events.length,
      exclusionRulesCount: exclusionRules.length,
      dismissedCount: dismissedArticleIds.length,
      onAddManualKeyword: addManualKeyword,
      onSelectKeywordFilter: setActiveKeywordFilter,
      onTogglePinKeyword: togglePinKeyword,
      onMuteKeyword: muteKeyword,
      onUnmuteKeyword: unmuteKeyword,
      onChangeHalfLifeDays: setHalfLifeDays,
      onReopenOnboarding: handleReopenOnboardingFromPanel,
      onResetHistory: resetHistory,
    }),
    [
      keywordScores,
      mutedRules,
      settings,
      effectiveLanguage,
      activeKeywordFilter,
      events.length,
      exclusionRules.length,
      dismissedArticleIds.length,
      addManualKeyword,
      setActiveKeywordFilter,
      togglePinKeyword,
      muteKeyword,
      unmuteKeyword,
      setHalfLifeDays,
      handleReopenOnboardingFromPanel,
      resetHistory,
    ]
  );

  return (
    <ErrorBoundary
      title="뉴스 피드를 표시하는 중 문제가 발생했습니다"
      description="일시적인 렌더링 오류가 발생했습니다. 아래 버튼을 눌러 다시 시도해 주세요."
      retryLabel="다시 시도"
    >
      <div className="min-h-dvh bg-[#faf9f6] text-zinc-900 dark:bg-[#0b0c0f] dark:text-zinc-100">
        <HeaderBar
          selectedCategory={selectedCategory}
          selectedLanguage={effectiveLanguage}
          selectedSortOrder={effectiveSortOrder}
          searchQuery={searchQuery}
          bookmarkCount={bookmarks.length}
          offlineCount={offlineCount}
          interestCount={keywordScores.length}
          activeDynamicQueries={activeDynamicQueries}
          isRefreshing={isLoadingDefault || activeDynamicQueries.length > 0}
          isOnline={isOnline}
          canInstallPwa={canInstallPwa}
          themeMode={settings.themeMode}
          onSelectThemeMode={setThemeMode}
          onInstallPwa={handleInstallPwa}
          onSelectCategory={setSelectedCategory}
          onSelectLanguage={setSelectedLanguage}
          onSelectSortOrder={setSelectedSortOrder}
          onSearchQueryChange={setSearchQuery}
          onRefresh={handleRefresh}
          onOpenMobileInterests={handleOpenMobileInterests}
          currentUser={effectiveUser}
          onLogout={handleLogout}
        />

        {effectiveUser?.mustChangePassword && !passwordBannerDismissed && (
          <div
            role="status"
            className="border-b border-amber-200/90 bg-amber-50/95 dark:border-amber-400/25 dark:bg-amber-500/10"
          >
            <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-2 px-3.5 py-2 text-xs text-amber-900 sm:px-6 lg:px-8 dark:text-amber-200">
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">
                  임시 비밀번호를 사용 중입니다.{' '}
                  <Link
                    href="/admin#admin-account"
                    className="font-bold underline hover:text-amber-950 dark:hover:text-white"
                  >
                    비밀번호 변경하기 →
                  </Link>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPasswordBannerDismissed(true)}
                aria-label="비밀번호 변경 안내 닫기"
                className="rounded p-1 text-amber-700 hover:bg-amber-200/60 dark:text-amber-300 dark:hover:bg-amber-400/20"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <main className="mx-auto max-w-[1320px] px-3.5 pt-4 pb-[calc(1.5rem+var(--znews-app-bottom-inset,0px))] sm:px-6 sm:py-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_310px] lg:gap-10">
            <FeedList
              articles={visibleArticles}
              sourceStatuses={sourceStatuses}
              isLoadingDefault={isLoadingDefault}
              defaultError={defaultError}
              selectedCategory={selectedCategory}
              selectedSortOrder={effectiveSortOrder}
              activeKeywordFilter={activeKeywordFilter}
              searchQuery={searchQuery}
              isHydrated={isHydrated}
              likedIds={likedIds}
              bookmarkedIds={bookmarkedIds}
              readIds={readIds}
              offlineArticlesById={offlineArticlesById}
              savingOfflineIds={savingOfflineIdSet}
              isBatchSavingOffline={isBatchSavingOffline}
              isOnline={isOnline}
              onClearKeywordFilter={handleClearKeywordFilter}
              onSearchQueryChange={setSearchQuery}
              onRetry={handleRefresh}
              onReopenOnboarding={reopenOnboarding}
              onArticleClick={handleArticleClick}
              onToggleLike={handleToggleLike}
              onToggleBookmark={handleToggleBookmark}
              onDismissArticle={handleDismissArticle}
              onKeywordClick={handleKeywordClick}
              onSaveOffline={handleSaveOffline}
              onOpenOfflineReader={handleOpenOfflineReader}
              onBatchSaveOffline={handleBatchSaveOffline}
              onEnrichArticles={handleEnrichArticles}
            />

            <aside
              aria-label="관심사 및 설정"
              className="hidden border-l border-stone-200/90 pl-7 lg:block dark:border-zinc-800/80"
            >
              <div className="sticky top-28 max-h-[calc(100dvh-8rem)] overflow-y-auto pr-1">
                <InterestPanel {...sharedPanelProps} />
              </div>
            </aside>
          </div>
        </main>

        <MobileInterestDrawer
          isOpen={isMobileDrawerOpen}
          onClose={handleCloseMobileDrawer}
          {...sharedPanelProps}
        />

        <OnboardingModal
          isOpen={isOnboardingOpen}
          onComplete={completeOnboarding}
          onDismiss={handleOnboardingDismiss}
        />

        <OfflineReaderModal
          article={readerArticle}
          record={readerArticle ? (offlineArticlesById[readerArticle.id] ?? null) : null}
          isLoading={readerArticle ? savingOfflineIdSet.has(readerArticle.id) : false}
          isOnline={isOnline}
          onClose={handleCloseReader}
          onSaveOffline={handleSaveOffline}
          onRemoveOffline={handleRemoveOffline}
        />

        {showScrollTop && (
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="맨 위로 이동"
            title="맨 위로 이동"
            className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom),var(--znews-app-bottom-inset,0px))] z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-stone-200/90 bg-white/95 text-zinc-800 shadow-lg backdrop-blur-md transition-transform hover:scale-105 hover:border-indigo-300 hover:text-indigo-700 active:scale-95 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-100 dark:hover:border-indigo-400/60"
          >
            <ArrowUp className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        )}

        <StoreToastBanner />
      </div>
    </ErrorBoundary>
  );
}
