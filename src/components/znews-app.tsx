'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import type { Article, FeedLanguageFilter, FeedSortOrder } from '@/domain/types';
import { useOnlineStatus, usePwaInstallPrompt } from '@/hooks/use-online-status';
import { useNewsStore } from '@/store/use-news-store';
import { FeedList } from './feed-list';
import { HeaderBar } from './header-bar';
import { InterestPanel } from './interest-panel';
import { LoginModal } from './login-modal';
import { MobileInterestDrawer } from './mobile-interest-drawer';
import { OfflineReaderModal } from './offline-reader-modal';
import { OnboardingModal } from './onboarding-modal';
import { ToastBanner } from './toast-banner';

export interface ZNewsAppProps {
  initialSortOrder?: FeedSortOrder;
  initialLanguage?: FeedLanguageFilter;
  initialAuthEnabled?: boolean;
  initialAuthenticated?: boolean;
}

export function ZNewsApp({
  initialSortOrder,
  initialLanguage,
  initialAuthEnabled,
  initialAuthenticated,
}: ZNewsAppProps = {}) {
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
  const authEnabled = useNewsStore((s) => s.authEnabled);
  const isAuthenticated = useNewsStore((s) => s.isAuthenticated);
  const authResolved = useNewsStore((s) => s.authResolved);
  const isLoginModalOpen = useNewsStore((s) => s.isLoginModalOpen);
  const loginModalMessage = useNewsStore((s) => s.loginModalMessage);
  const toast = useNewsStore((s) => s.toast);
  const offlineArticlesById = useNewsStore((s) => s.offlineArticlesById);
  const savingOfflineIds = useNewsStore((s) => s.savingOfflineIds);
  const isBatchSavingOffline = useNewsStore((s) => s.isBatchSavingOffline);

  const hydrate = useNewsStore((s) => s.hydrate);
  const syncFromServer = useNewsStore((s) => s.syncFromServer);
  const setAuthStatus = useNewsStore((s) => s.setAuthStatus);
  const openLoginModal = useNewsStore((s) => s.openLoginModal);
  const closeLoginModal = useNewsStore((s) => s.closeLoginModal);
  const login = useNewsStore((s) => s.login);
  const logout = useNewsStore((s) => s.logout);
  const clearToast = useNewsStore((s) => s.clearToast);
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
  const lastSyncAtRef = useRef(0);
  const wasOfflineRef = useRef(false);
  const hasAutoPrefetchedRef = useRef(false);

  useEffect(() => {
    if (initialAuthEnabled !== undefined) {
      setAuthStatus({
        authEnabled: initialAuthEnabled,
        authenticated: initialAuthenticated ?? !initialAuthEnabled,
      });
    }
  }, [initialAuthEnabled, initialAuthenticated, setAuthStatus]);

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

  const visibleArticles = useMemo(
    () => useNewsStore.getState().getVisibleArticles(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedCategory,
      selectedLanguage,
      selectedSortOrder,
      activeKeywordFilter,
      searchQuery,
      bookmarks,
      offlineArticlesById,
      defaultArticles,
      dynamicArticlesByKey,
      keywordScores,
      settings,
      exclusionRules,
      dismissedArticleIds,
      negativeAffinities,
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

  const effectiveAuthEnabled = authResolved ? authEnabled : (initialAuthEnabled ?? authEnabled);
  const effectiveAuthenticated = authResolved
    ? isAuthenticated
    : (initialAuthenticated ?? isAuthenticated);

  const isOnboardingOpen =
    isHydrated &&
    (!effectiveAuthEnabled || effectiveAuthenticated) &&
    (!settings.onboardingCompleted || showOnboardingOverride);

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

  const handleEnrichArticles = useCallback(
    (articles: Parameters<typeof enrichVisibleArticles>[0]) => {
      void enrichVisibleArticles(articles);
    },
    [enrichVisibleArticles]
  );

  const effectiveLanguage = isHydrated ? selectedLanguage : (initialLanguage ?? selectedLanguage);
  const effectiveSortOrder = isHydrated
    ? selectedSortOrder
    : (initialSortOrder ?? selectedSortOrder);

  const sharedPanelProps = {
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
    onReopenOnboarding: () => {
      setIsMobileDrawerOpen(false);
      reopenOnboarding();
    },
    onResetHistory: resetHistory,
  };

  return (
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
        onInstallPwa={() => void promptInstall()}
        onSelectCategory={setSelectedCategory}
        onSelectLanguage={setSelectedLanguage}
        onSelectSortOrder={setSelectedSortOrder}
        onSearchQueryChange={setSearchQuery}
        onRefresh={() => void refreshAllFeeds()}
        onOpenMobileInterests={() => setIsMobileDrawerOpen(true)}
        authEnabled={effectiveAuthEnabled}
        isAuthenticated={effectiveAuthenticated}
        onOpenLogin={() =>
          openLoginModal('설정을 변경하거나 관리자 기능을 사용하려면 로그인하세요.')
        }
        onLogout={() => void logout()}
      />

      <main className="mx-auto max-w-[1320px] px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8">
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
            onClearKeywordFilter={() => setActiveKeywordFilter(null)}
            onSearchQueryChange={setSearchQuery}
            onRetry={() => void refreshAllFeeds()}
            onReopenOnboarding={reopenOnboarding}
            onArticleClick={(article) => void recordArticleClick(article)}
            onToggleLike={(article) => void toggleLike(article)}
            onToggleBookmark={(article) => void toggleBookmark(article)}
            onDismissArticle={(article, quickExclusion) =>
              void dismissArticle(article, quickExclusion)
            }
            onKeywordClick={handleKeywordClick}
            onSaveOffline={(article) => void saveArticleOffline(article)}
            onOpenOfflineReader={handleOpenOfflineReader}
            onBatchSaveOffline={(articles) => void saveArticlesOfflineBatch(articles)}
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
        onClose={() => setIsMobileDrawerOpen(false)}
        {...sharedPanelProps}
      />

      <OnboardingModal
        isOpen={isOnboardingOpen}
        onComplete={(keywords) => completeOnboarding(keywords)}
        onDismiss={handleOnboardingDismiss}
      />

      <LoginModal
        isOpen={isLoginModalOpen}
        message={loginModalMessage}
        onLogin={login}
        onClose={closeLoginModal}
      />

      <OfflineReaderModal
        article={readerArticle}
        record={readerArticle ? (offlineArticlesById[readerArticle.id] ?? null) : null}
        isLoading={readerArticle ? savingOfflineIdSet.has(readerArticle.id) : false}
        isOnline={isOnline}
        onClose={() => setReaderArticle(null)}
        onSaveOffline={(article) => void saveArticleOffline(article)}
        onRemoveOffline={(articleId) => void removeOfflineArticle(articleId)}
      />

      <ToastBanner toast={toast} onDismiss={clearToast} />
    </div>
  );
}
