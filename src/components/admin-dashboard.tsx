'use client';

import { ErrorBoundary } from '@zebra/core/client';
import { EyeOff, FilterX, Hash, LogOut, SlidersHorizontal, Sparkles, User } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo } from 'react';
import type { AuthUser } from '@/domain/auth';
import { selectDynamicQuerySpecs } from '@/domain/scoring/time-decay';
import { useNewsStore } from '@/store/use-news-store';
import { AccountSecuritySection } from './admin/account-security-section';
import { AlgorithmSettingsSection } from './admin/algorithm-settings-section';
import { ExclusionRulesSection } from './admin/exclusion-rules-section';
import { ThemeSettingsSection } from './admin/theme-settings-section';
import { TopKeywordsSection } from './admin/top-keywords-section';
import { StoreToastBanner } from './toast-banner';

const TOP_KEYWORDS_LIMIT = 30;

function AdminStatCard({
  label,
  value,
  unit,
  icon,
}: {
  label: string;
  value: string | number;
  unit?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-stone-200/90 bg-white p-3.5 sm:p-4 dark:border-zinc-800/85 dark:bg-[#12141a]">
      <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-stone-600 uppercase dark:text-zinc-400">
        <span>{label}</span>
        {icon}
      </div>
      <p className="mt-1.5 text-xl font-extrabold tracking-tight tabular-nums text-zinc-950 sm:text-2xl dark:text-white">
        {value}
        {unit && (
          <span className="ml-1 text-xs font-semibold text-stone-600 dark:text-zinc-400">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

export interface AdminDashboardProps {
  initialUser?: AuthUser | null;
}

export function AdminDashboard({ initialUser }: AdminDashboardProps = {}) {
  const router = useRouter();

  const isHydrated = useNewsStore((s) => s.isHydrated);
  const currentUser = useNewsStore((s) => s.currentUser);
  const authResolved = useNewsStore((s) => s.authResolved);
  const sessionExpired = useNewsStore((s) => s.sessionExpired);
  const events = useNewsStore((s) => s.events);
  const rules = useNewsStore((s) => s.rules);
  const exclusionRules = useNewsStore((s) => s.exclusionRules);
  const dismissedArticleIds = useNewsStore((s) => s.dismissedArticleIds);
  const settings = useNewsStore((s) => s.settings);
  const keywordScores = useNewsStore((s) => s.keywordScores);
  const negativeAffinities = useNewsStore((s) => s.negativeAffinities);
  const selectedLanguage = useNewsStore((s) => s.selectedLanguage);
  const offlineArticlesById = useNewsStore((s) => s.offlineArticlesById);

  const hydrate = useNewsStore((s) => s.hydrate);
  const syncFromServer = useNewsStore((s) => s.syncFromServer);
  const setCurrentUser = useNewsStore((s) => s.setCurrentUser);
  const logout = useNewsStore((s) => s.logout);
  const showToast = useNewsStore((s) => s.showToast);
  const getTopKeywords = useNewsStore((s) => s.getTopKeywords);
  const addManualKeyword = useNewsStore((s) => s.addManualKeyword);
  const renameKeyword = useNewsStore((s) => s.renameKeyword);
  const deleteKeyword = useNewsStore((s) => s.deleteKeyword);
  const adjustKeywordBoost = useNewsStore((s) => s.adjustKeywordBoost);
  const togglePinKeyword = useNewsStore((s) => s.togglePinKeyword);
  const muteKeyword = useNewsStore((s) => s.muteKeyword);
  const unmuteKeyword = useNewsStore((s) => s.unmuteKeyword);
  const addExclusionRule = useNewsStore((s) => s.addExclusionRule);
  const deleteExclusionRule = useNewsStore((s) => s.deleteExclusionRule);
  const clearDismissedArticles = useNewsStore((s) => s.clearDismissedArticles);
  const clearOfflineArticles = useNewsStore((s) => s.clearOfflineArticles);
  const setHalfLifeDays = useNewsStore((s) => s.setHalfLifeDays);
  const setColorTheme = useNewsStore((s) => s.setColorTheme);
  const setThemeMode = useNewsStore((s) => s.setThemeMode);
  const reopenOnboarding = useNewsStore((s) => s.reopenOnboarding);
  const resetHistory = useNewsStore((s) => s.resetHistory);

  useEffect(() => {
    if (initialUser !== undefined) {
      setCurrentUser(initialUser);
    }
  }, [initialUser, setCurrentUser]);

  useEffect(() => {
    if (sessionExpired && typeof window !== 'undefined') {
      // Full navigation ensures RSC cache and client state reset cleanly after session expiry.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/login?next=/admin&expired=1');
    }
  }, [sessionExpired]);

  useEffect(() => {
    if (!isHydrated) {
      void hydrate();
    }
  }, [isHydrated, hydrate]);

  useEffect(() => {
    let lastSyncAt = 0;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const nowMs = Date.now();
      if (nowMs - lastSyncAt < 5_000) return;
      lastSyncAt = nowMs;
      void syncFromServer();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [syncFromServer]);

  const topKeywords = useMemo(() => {
    return getTopKeywords(TOP_KEYWORDS_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getTopKeywords, keywordScores]);

  const activeDynamicKeywords = useMemo(() => {
    const specs = selectDynamicQuerySpecs(
      keywordScores,
      settings.maxDynamicKeywords,
      selectedLanguage
    );
    return new Set(specs.map((spec) => spec.keyword));
  }, [keywordScores, settings.maxDynamicKeywords, selectedLanguage]);

  const mutedRules = useMemo(() => rules.filter((rule) => rule.status === 'muted'), [rules]);

  const effectiveUser = authResolved ? currentUser : (initialUser ?? currentUser);

  const handleReopenOnboarding = () => {
    reopenOnboarding();
    router.push('/');
  };

  const handleLogout = () => {
    void logout().then(() => {
      if (typeof window !== 'undefined') {
        // Full navigation ensures RSC cache and client state reset cleanly after logout.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign('/login');
      }
    });
  };

  return (
    <ErrorBoundary
      title="관리자 화면을 표시하는 중 문제가 발생했습니다"
      description="일시적인 오류가 발생했습니다. 아래 버튼을 눌러 다시 시도해 주세요."
      retryLabel="다시 시도"
    >
      <div className="min-h-dvh bg-[#faf9f6] text-zinc-900 dark:bg-[#0b0c0f] dark:text-zinc-100">
        {/* Single-row compact mobile admin header + quick section jump pills */}
        <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-[#faf9f6]/94 backdrop-blur-xl dark:border-zinc-800/85 dark:bg-[#0b0c0f]/92">
          <div className="mx-auto max-w-[1320px] px-3.5 sm:px-6 lg:px-8">
            <div className="flex min-h-12 items-center justify-between gap-2 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <Link
                  href="/"
                  aria-label="뉴스 피드로 돌아가기"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 sm:min-h-8 sm:rounded-lg dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
                >
                  <span className="sm:hidden" aria-hidden="true">
                    ← 피드
                  </span>
                  <span className="hidden sm:inline" aria-hidden="true">
                    ← 뉴스 피드로 돌아가기
                  </span>
                </Link>

                <div className="min-w-0">
                  <h1 className="truncate text-sm font-extrabold tracking-tight text-zinc-950 sm:text-base dark:text-white">
                    <span className="sm:hidden">zNews 관리</span>
                    <span className="hidden sm:inline">
                      zNews 관리 — 키워드 &amp; 제외 필터 &amp; 계정
                    </span>
                  </h1>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {effectiveUser && (
                  <span className="hidden min-h-8 max-w-[130px] shrink-0 items-center gap-1 truncate rounded-lg border border-stone-200/90 bg-stone-50 px-2.5 py-1 text-xs font-semibold text-zinc-700 md:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
                    <User
                      className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                    <span className="truncate">{effectiveUser.username}</span>
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleReopenOnboarding}
                  aria-label="초기 10개 키워드 온보딩 다시 열기"
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 sm:min-h-8 sm:rounded-lg dark:bg-indigo-500 dark:hover:bg-indigo-400"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sm:hidden" aria-hidden="true">
                    온보딩
                  </span>
                  <span className="hidden sm:inline" aria-hidden="true">
                    초기 10개 키워드 온보딩 다시 열기
                  </span>
                </button>

                {effectiveUser && (
                  <button
                    type="button"
                    onClick={handleLogout}
                    aria-label="로그아웃"
                    className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-stone-200/90 bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-stone-50 sm:min-h-8 sm:rounded-lg dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">로그아웃</span>
                  </button>
                )}
              </div>
            </div>

            <nav
              aria-label="관리자 섹션 바로가기"
              className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-t border-stone-200/75 py-1.5 lg:hidden dark:border-zinc-800/75"
            >
              {[
                { href: '#admin-keywords', label: 'Top 30 키워드' },
                { href: '#admin-exclusions', label: '제외 규칙' },
                { href: '#admin-theme', label: '테마 · 외관' },
                { href: '#admin-algorithm', label: '알고리즘' },
                ...(effectiveUser ? [{ href: '#admin-account', label: '계정 · 비밀번호' }] : []),
              ].map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="inline-flex min-h-8 shrink-0 items-center rounded-full border border-stone-200/90 bg-white px-3 py-1 text-xs font-semibold text-stone-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>
        </header>

        <main className="mx-auto max-w-[1320px] space-y-5 px-3.5 pt-4 pb-[calc(1.5rem+var(--znews-app-bottom-inset,0px))] sm:space-y-6 sm:px-6 sm:py-6 lg:px-8">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <AdminStatCard
              label="활성 키워드 수"
              value={keywordScores.length}
              unit="개"
              icon={
                <Hash
                  className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400"
                  aria-hidden="true"
                />
              }
            />
            <AdminStatCard
              label="등록된 제외 규칙 수"
              value={exclusionRules.length}
              unit="개"
              icon={
                <FilterX
                  className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400"
                  aria-hidden="true"
                />
              }
            />
            <AdminStatCard
              label="숨긴 기사 수"
              value={dismissedArticleIds.length}
              unit="건"
              icon={
                <EyeOff
                  className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                  aria-hidden="true"
                />
              }
            />
            <AdminStatCard
              label="현재 반감기"
              value={`${settings.halfLifeDays}일`}
              icon={
                <SlidersHorizontal
                  className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              }
            />
          </div>

          <TopKeywordsSection
            isHydrated={isHydrated}
            topKeywords={topKeywords}
            totalKeywordsCount={keywordScores.length}
            activeDynamicKeywords={activeDynamicKeywords}
            selectedLanguage={selectedLanguage}
            onAddManualKeyword={addManualKeyword}
            onRenameKeyword={renameKeyword}
            onDeleteKeyword={deleteKeyword}
            onAdjustKeywordBoost={adjustKeywordBoost}
            onTogglePinKeyword={togglePinKeyword}
            onMuteKeyword={muteKeyword}
          />

          <ExclusionRulesSection
            topKeywords={topKeywords}
            keywordScores={keywordScores}
            exclusionRules={exclusionRules}
            negativeAffinities={negativeAffinities}
            onAddExclusionRule={addExclusionRule}
            onDeleteExclusionRule={deleteExclusionRule}
          />

          <ThemeSettingsSection
            colorTheme={settings.colorTheme}
            themeMode={settings.themeMode}
            onSelectColorTheme={setColorTheme}
            onSelectThemeMode={setThemeMode}
          />

          <AlgorithmSettingsSection
            settings={settings}
            eventsCount={events.length}
            mutedRules={mutedRules}
            dismissedCount={dismissedArticleIds.length}
            offlineSavedCount={Object.keys(offlineArticlesById).length}
            onChangeHalfLifeDays={setHalfLifeDays}
            onUnmuteKeyword={unmuteKeyword}
            onClearDismissedArticles={clearDismissedArticles}
            onClearOfflineArticles={clearOfflineArticles}
            onResetHistory={resetHistory}
          />

          {effectiveUser && (
            <AccountSecuritySection
              user={effectiveUser}
              onUserUpdated={setCurrentUser}
              onNotify={showToast}
            />
          )}
        </main>

        <StoreToastBanner />
      </div>
    </ErrorBoundary>
  );
}
