'use client';

import { cn } from '@zebra/core';
import {
  ChevronDown,
  Download,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import type { AuthUser } from '@/domain/auth';
import { DEFAULT_THEME_MODE, THEME_MODE_OPTIONS, type ThemeMode } from '@/domain/theme';
import type { FeedCategoryFilter, FeedLanguageFilter, FeedSortOrder } from '@/domain/types';
import { useNativeDialog } from '@/hooks/use-native-dialog';
import { KeywordExpressionPreview } from './keyword-expression-preview';

export interface HeaderBarProps {
  selectedCategory: FeedCategoryFilter;
  selectedLanguage: FeedLanguageFilter;
  selectedSortOrder: FeedSortOrder;
  searchQuery?: string;
  bookmarkCount: number;
  offlineCount?: number;
  interestCount: number;
  activeDynamicQueries: string[];
  isRefreshing: boolean;
  isOnline?: boolean;
  canInstallPwa?: boolean;
  themeMode?: ThemeMode;
  onSelectThemeMode?: (mode: ThemeMode) => void | Promise<void>;
  onInstallPwa?: () => void;
  onSelectCategory: (category: FeedCategoryFilter) => void;
  onSelectLanguage: (language: FeedLanguageFilter) => void;
  onSelectSortOrder: (sortOrder: FeedSortOrder) => void;
  onSearchQueryChange?: (query: string) => void;
  onRefresh: () => void;
  onOpenMobileInterests: () => void;
  currentUser?: AuthUser | null;
  onLogout?: () => void;
}

const CATEGORY_OPTIONS: Array<{ value: FeedCategoryFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'personalized', label: '맞춤 추천' },
  { value: 'general', label: '종합·사회' },
  { value: 'economy', label: '경제' },
  { value: 'world', label: '세계' },
  { value: 'tech-science', label: '테크·과학' },
  { value: 'culture-sports', label: '문화·스포츠' },
  { value: 'bookmarks', label: '북마크' },
  { value: 'offline', label: '오프라인' },
];

const LANGUAGE_OPTIONS: Array<{ value: FeedLanguageFilter; label: string; shortLabel: string }> = [
  { value: 'all', label: '전체', shortLabel: '전체' },
  { value: 'ko', label: '한국어', shortLabel: '한국어' },
  { value: 'en', label: 'English', shortLabel: 'EN' },
];

const SORT_OPTIONS: Array<{ value: FeedSortOrder; label: string }> = [
  { value: 'recommended', label: '추천순' },
  { value: 'latest', label: '최신순' },
];

const NEXT_THEME_MODE: Record<ThemeMode, ThemeMode> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  system: '시스템 설정',
  light: '라이트 모드',
  dark: '다크 모드',
};

function formatDynamicStatusText(queries: string[]): string {
  const preview = queries.slice(0, 2).join(', ');
  const extra = queries.length > 2 ? ` 외 ${queries.length - 2}개` : '';
  return `${preview}${extra} 최신 기사 검색 중...`;
}

export const HeaderBar = memo(function HeaderBar({
  selectedCategory,
  selectedLanguage,
  selectedSortOrder,
  searchQuery = '',
  bookmarkCount,
  offlineCount = 0,
  interestCount,
  activeDynamicQueries,
  isRefreshing,
  isOnline = true,
  canInstallPwa = false,
  themeMode = DEFAULT_THEME_MODE,
  onSelectThemeMode,
  onInstallPwa,
  onSelectCategory,
  onSelectLanguage,
  onSelectSortOrder,
  onSearchQueryChange,
  onRefresh,
  onOpenMobileInterests,
  currentUser = null,
  onLogout,
}: HeaderBarProps) {
  const searchInputId = useId();
  const filterSheetTitleId = useId();
  const moreSheetTitleId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Compact Editorial (Option A): keep mobile search, filter sheet, and overflow utilities on-demand
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isHeaderCollapsed, setIsHeaderCollapsed] = useState(false);

  const isSearchExpanded = isMobileSearchOpen || searchQuery.length > 0;
  const closeFilterSheet = useCallback(() => setIsFilterSheetOpen(false), []);
  const closeMoreMenu = useCallback(() => setIsMoreMenuOpen(false), []);

  const { dialogRef: filterDialogRef, dialogProps: filterDialogProps } = useNativeDialog({
    isOpen: isFilterSheetOpen,
    onDismiss: closeFilterSheet,
  });

  const { dialogRef: moreDialogRef, dialogProps: moreDialogProps } = useNativeDialog({
    isOpen: isMoreMenuOpen,
    onDismiss: closeMoreMenu,
  });

  const handleToggleMobileSearch = useCallback(() => {
    if (isSearchExpanded && !searchQuery) {
      setIsMobileSearchOpen(false);
      return;
    }
    if (isSearchExpanded && searchQuery && onSearchQueryChange) {
      onSearchQueryChange('');
      setIsMobileSearchOpen(false);
      return;
    }
    setIsHeaderCollapsed(false);
    setIsMobileSearchOpen(true);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, [isSearchExpanded, searchQuery, onSearchQueryChange]);

  const handleCycleThemeMode = useCallback(() => {
    if (!onSelectThemeMode) return;
    void onSelectThemeMode(NEXT_THEME_MODE[themeMode]);
  }, [onSelectThemeMode, themeMode]);

  useEffect(() => {
    if (!onSearchQueryChange) return;
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      setIsHeaderCollapsed(false);
      setIsMobileSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [onSearchQueryChange]);

  // Collapse Row 1 while scrolling down on mobile/tablet so sticky chrome shrinks to ~40px (content-first)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let lastY = Math.max(0, window.scrollY);
    let ticking = false;

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const y = Math.max(0, Math.min(window.scrollY, maxScroll));
        const delta = y - lastY;

        if (y < 24 || delta < -6) {
          setIsHeaderCollapsed(false);
        } else if (delta > 8 && y > 56) {
          setIsHeaderCollapsed(true);
        }
        lastY = y;
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const effectiveCollapsed =
    isHeaderCollapsed && !isSearchExpanded && !isFilterSheetOpen && !isMoreMenuOpen;

  const activeSortLabel =
    SORT_OPTIONS.find((opt) => opt.value === selectedSortOrder)?.label ?? '추천순';
  const activeLangShortLabel =
    LANGUAGE_OPTIONS.find((opt) => opt.value === selectedLanguage)?.shortLabel ?? '전체';
  const hasNonDefaultFilter = selectedSortOrder !== 'recommended' || selectedLanguage !== 'all';

  const CurrentThemeIcon = themeMode === 'light' ? Sun : themeMode === 'dark' ? Moon : Monitor;

  return (
    <>
      <header
        data-collapsed={effectiveCollapsed ? 'true' : 'false'}
        className="sticky top-0 z-30 border-b border-stone-200/90 bg-[#faf9f6]/94 backdrop-blur-xl transition-transform duration-200 will-change-transform motion-reduce:transition-none max-lg:data-[collapsed=true]:-translate-y-12 max-lg:focus-within:translate-y-0 dark:border-zinc-800/85 dark:bg-[#0b0c0f]/92"
      >
        <div className="mx-auto max-w-[1320px] px-3.5 sm:px-6 lg:px-8">
          {/* Tier 1: Compact 48px mobile masthead row with on-demand search & utility sheet */}
          <div
            data-testid="header-masthead-row"
            className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-x-3"
          >
            <div className="col-start-1 row-start-1 flex min-h-12 min-w-0 items-center gap-2.5 py-1.5">
              <Link
                href="/"
                className="group flex shrink-0 items-center gap-2 rounded-lg"
                onClick={() => onSelectCategory('all')}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-black tracking-tighter text-white shadow-xs transition-transform group-hover:scale-105 dark:from-indigo-500 dark:to-violet-500">
                  z
                </span>
                <div className="flex items-baseline gap-2 leading-none">
                  <span className="text-[16px] font-extrabold tracking-tight text-zinc-950 dark:text-white">
                    zNews
                  </span>
                  <span className="hidden text-[11px] font-medium tracking-wide text-stone-500 xl:inline dark:text-zinc-400">
                    Daily Intelligence
                  </span>
                </div>
              </Link>

              {activeDynamicQueries.length > 0 && (
                <div
                  role="status"
                  aria-live="polite"
                  className="hidden max-w-[230px] items-center gap-1.5 truncate rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 lg:inline-flex dark:border-indigo-400/25 dark:bg-indigo-500/15 dark:text-indigo-200"
                >
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
                </div>
              )}
            </div>

            {onSearchQueryChange && (
              <div
                data-testid="header-search-container"
                className={cn(
                  'col-span-2 row-start-2 min-w-0 pb-2.5 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:mx-auto lg:w-full lg:max-w-md lg:pb-0',
                  isSearchExpanded ? 'block' : 'hidden lg:block'
                )}
              >
                <div className="relative">
                  <label htmlFor={searchInputId} className="sr-only">
                    피드 내 기사 검색
                  </label>
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-500 lg:h-3.5 lg:w-3.5 dark:text-zinc-400"
                    aria-hidden="true"
                  />
                  {/* Use 16px text on mobile (<lg) to prevent iOS Safari auto-zoom on focus */}
                  <input
                    ref={searchInputRef}
                    id={searchInputId}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        if (searchQuery) {
                          onSearchQueryChange('');
                        } else {
                          setIsMobileSearchOpen(false);
                        }
                      }
                    }}
                    placeholder="기사·조건식 검색 (| & - 지원)"
                    className="w-full rounded-xl border border-stone-200/95 bg-white py-2 pr-10 pl-9 text-base text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.02)] placeholder:text-stone-500 focus:border-indigo-500 focus:bg-white focus:outline-none lg:rounded-full lg:py-1.5 lg:pr-9 lg:pl-8.5 lg:text-xs dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => onSearchQueryChange('')}
                      aria-label="검색어 지우기"
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1.5 text-stone-500 transition-colors hover:bg-stone-100 hover:text-zinc-800 lg:p-1 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                    >
                      <X className="h-4 w-4 lg:h-3.5 lg:w-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    <kbd
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-stone-200/90 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-500 lg:inline-block dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-400"
                    >
                      /
                    </kbd>
                  )}
                </div>
                <KeywordExpressionPreview value={searchQuery} className="mt-1.5" />
              </div>
            )}

            <div
              data-testid="header-utility-actions"
              className="col-start-2 row-start-1 flex min-h-12 min-w-0 items-center justify-end gap-1 py-1.5 sm:gap-1.5 lg:col-start-3"
            >
              {/* On-demand search toggle for mobile/tablet (<lg) to keep default sticky header compact */}
              {onSearchQueryChange && (
                <button
                  type="button"
                  onClick={handleToggleMobileSearch}
                  aria-expanded={isSearchExpanded}
                  aria-label={isSearchExpanded ? '검색 닫기' : '검색 열기'}
                  title={isSearchExpanded ? '검색 닫기' : '검색 열기'}
                  className={cn(
                    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors lg:hidden',
                    isSearchExpanded
                      ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-200 dark:ring-indigo-400/35'
                      : 'text-zinc-700 hover:bg-stone-200/60 dark:text-zinc-200 dark:hover:bg-zinc-800'
                  )}
                >
                  {isSearchExpanded ? (
                    <X className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Search className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              )}

              {onSelectThemeMode && (
                <button
                  type="button"
                  onClick={handleCycleThemeMode}
                  aria-label={`외관 모드 전환 (현재: ${THEME_MODE_LABELS[themeMode]})`}
                  title={`외관 모드: ${THEME_MODE_LABELS[themeMode]}`}
                  className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-stone-200/90 bg-white text-zinc-700 transition-colors hover:border-stone-300 hover:bg-stone-50 sm:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  <CurrentThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              {canInstallPwa && onInstallPwa && (
                <button
                  type="button"
                  onClick={onInstallPwa}
                  title="홈 화면에 앱으로 설치"
                  className="hidden min-h-8 shrink-0 items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/90 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-emerald-700 transition-colors hover:bg-emerald-100 sm:inline-flex dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>앱 설치</span>
                </button>
              )}

              <button
                type="button"
                onClick={onRefresh}
                disabled={isRefreshing || !isOnline}
                title={isOnline ? '새로고침' : '오프라인 상태에서는 새로고침할 수 없습니다'}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1 rounded-xl text-zinc-700 transition-colors hover:bg-stone-200/60 disabled:cursor-not-allowed disabled:opacity-50 sm:h-8 sm:w-auto sm:rounded-lg sm:border sm:border-stone-200/90 sm:bg-white sm:px-2.5 sm:text-xs sm:font-medium sm:hover:border-stone-300 sm:hover:bg-stone-50 dark:text-zinc-200 dark:hover:bg-zinc-800 sm:dark:border-zinc-800 sm:dark:bg-zinc-900 sm:dark:hover:border-zinc-700 sm:dark:hover:bg-zinc-800"
              >
                <RefreshCw
                  className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span className="sr-only sm:not-sr-only">새로고침</span>
              </button>

              <Link
                href="/admin"
                title="Top 30 / 필터 관리"
                className="hidden min-h-8 shrink-0 items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 sm:inline-flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
              >
                <Settings2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>관리자</span>
              </Link>

              {currentUser && (
                <div className="hidden items-center gap-1.5 sm:inline-flex">
                  <span
                    title={`${currentUser.username} (${currentUser.email})`}
                    className="inline-flex min-h-8 max-w-[140px] shrink-0 items-center gap-1 truncate rounded-lg border border-stone-200/90 bg-stone-50 px-2.5 py-1 text-xs font-semibold text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                  >
                    <User
                      className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                    <span className="truncate">{currentUser.username}</span>
                  </span>
                  <button
                    type="button"
                    onClick={onLogout}
                    title="로그아웃"
                    className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-600 transition-colors hover:bg-stone-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>로그아웃</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onOpenMobileInterests}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1 text-xs font-semibold whitespace-nowrap text-white shadow-xs transition-colors hover:bg-indigo-700 sm:min-h-8 sm:rounded-lg sm:px-2.5 lg:hidden dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular-nums">관심사 ({interestCount})</span>
              </button>

              {/* Mobile overflow utilities trigger (houses Admin, Theme Mode, Login/Logout, PWA Install) */}
              <button
                type="button"
                onClick={() => setIsMoreMenuOpen(true)}
                aria-expanded={isMoreMenuOpen}
                aria-label="더보기 메뉴"
                title="더보기 메뉴"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-700 transition-colors hover:bg-stone-200/60 sm:hidden dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <MoreHorizontal className="h-4.5 w-4.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Mobile/tablet dynamic query status pill (only when active) */}
          {activeDynamicQueries.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="mb-1.5 flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 lg:hidden dark:border-indigo-400/25 dark:bg-indigo-500/15 dark:text-indigo-200"
            >
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
            </div>
          )}

          {/* Tier 2: Single-row category strip + compact mobile filter sheet trigger (eliminates 4th sticky row) */}
          <div className="flex items-center justify-between gap-2 border-t border-stone-200/75 dark:border-zinc-800/75">
            <div className="editorial-tab-fade-wrap min-w-0 flex-1">
              <nav
                aria-label="카테고리 필터"
                className="no-scrollbar editorial-tab-fade flex min-w-0 snap-x items-center gap-0.5 overflow-x-auto pr-5 sm:gap-1 sm:pr-0"
              >
                {CATEGORY_OPTIONS.map((option) => {
                  const active = selectedCategory === option.value;
                  const label =
                    option.value === 'bookmarks'
                      ? `북마크 (${bookmarkCount})`
                      : option.value === 'offline'
                        ? `오프라인 (${offlineCount})`
                        : option.label;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectCategory(option.value)}
                      className={cn(
                        'relative min-h-10 shrink-0 snap-start px-2.5 py-2 text-xs tabular-nums transition-colors sm:min-h-9',
                        active
                          ? 'font-bold text-zinc-950 dark:text-white'
                          : 'font-medium text-stone-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                      )}
                    >
                      <span>{label}</span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-2 bottom-0 border-b-2 border-indigo-600 dark:border-indigo-400"
                        />
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Compact mobile sort & language pill button (<sm) */}
            <button
              type="button"
              onClick={() => setIsFilterSheetOpen(true)}
              aria-expanded={isFilterSheetOpen}
              aria-label={`정렬 및 언어 필터 (${activeSortLabel} · ${activeLangShortLabel})`}
              className={cn(
                'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors sm:hidden',
                hasNonDefaultFilter
                  ? 'border-indigo-200 bg-indigo-50/90 text-indigo-700 dark:border-indigo-400/35 dark:bg-indigo-500/15 dark:text-indigo-200'
                  : 'border-stone-200/95 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200'
              )}
            >
              <span>
                {activeSortLabel} · {activeLangShortLabel}
              </span>
              <ChevronDown className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
            </button>

            {/* Desktop & tablet inline sort/language switches (>=sm) */}
            <div className="hidden shrink-0 items-center gap-1.5 py-1 sm:flex">
              <div
                role="group"
                aria-label="정렬 기준"
                className="inline-flex shrink-0 items-center rounded-lg border border-stone-200/90 bg-stone-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
              >
                {SORT_OPTIONS.map((option) => {
                  const active = selectedSortOrder === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectSortOrder(option.value)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[11px] font-semibold transition-all',
                        active
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-700 dark:text-white'
                          : 'text-stone-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="언어 필터"
                className="inline-flex shrink-0 items-center rounded-lg border border-stone-200/90 bg-stone-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
              >
                {LANGUAGE_OPTIONS.map((option) => {
                  const active = selectedLanguage === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectLanguage(option.value)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[11px] font-semibold transition-all sm:px-2.5',
                        active
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-700 dark:text-white'
                          : 'text-stone-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {!isOnline && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 border-t border-amber-200/80 bg-amber-50/90 py-1.5 text-[11px] font-semibold text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <div className="flex items-center gap-1.5">
                <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  오프라인 모드 · 저장된 피드와 오프라인 기사 {offlineCount}건을 읽을 수 있습니다.
                </span>
              </div>
              {offlineCount > 0 && selectedCategory !== 'offline' && (
                <button
                  type="button"
                  onClick={() => onSelectCategory('offline')}
                  className="shrink-0 rounded-md bg-amber-900/10 px-2 py-0.5 text-[11px] font-bold hover:bg-amber-900/20 dark:bg-amber-300/15 dark:hover:bg-amber-300/25"
                >
                  저장함 보기
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Mobile Sort & Language Filter Bottom Sheet: full-viewport transparent dialog shell prevents Android WebView top-layer collapse */}
      <dialog
        ref={filterDialogRef}
        aria-labelledby={filterSheetTitleId}
        {...filterDialogProps}
        className="fixed top-0 right-0 bottom-0 left-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-zinc-900 dark:text-zinc-100"
      >
        {isFilterSheetOpen && (
          <div
            data-testid="filter-sheet-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) closeFilterSheet();
            }}
            className="flex h-full w-full flex-col justify-end"
          >
            <div className="pb-safe max-h-[85%] w-full overflow-y-auto rounded-t-3xl border-t border-stone-200/90 bg-[#faf9f6] px-5 pt-2.5 shadow-2xl sm:mx-auto sm:max-w-lg sm:border-x dark:border-zinc-800 dark:bg-[#111318]">
              <div
                aria-hidden="true"
                className="mx-auto mb-3 h-1 w-10 rounded-full bg-stone-300 dark:bg-zinc-700"
              />
              <div className="mb-4 flex items-center justify-between">
                <h2 id={filterSheetTitleId} className="text-base font-extrabold tracking-tight">
                  정렬 · 언어 필터
                </h2>
                <button
                  type="button"
                  onClick={closeFilterSheet}
                  aria-label="필터 창 닫기"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-stone-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-4 pb-2">
                <div>
                  <p className="mb-2 text-xs font-bold text-stone-600 dark:text-zinc-400">
                    정렬 기준
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {SORT_OPTIONS.map((option) => {
                      const active = selectedSortOrder === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            onSelectSortOrder(option.value);
                            closeFilterSheet();
                          }}
                          className={cn(
                            'min-h-11 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors',
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs dark:border-indigo-500 dark:bg-indigo-500'
                              : 'border-stone-200 bg-white text-zinc-800 hover:bg-stone-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200'
                          )}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-bold text-stone-600 dark:text-zinc-400">
                    언어 필터
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {LANGUAGE_OPTIONS.map((option) => {
                      const active = selectedLanguage === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            onSelectLanguage(option.value);
                            closeFilterSheet();
                          }}
                          className={cn(
                            'min-h-11 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-colors',
                            active
                              ? 'border-indigo-600 bg-indigo-600 text-white shadow-xs dark:border-indigo-500 dark:bg-indigo-500'
                              : 'border-stone-200 bg-white text-zinc-800 hover:bg-stone-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200'
                          )}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </dialog>

      {/* Mobile More Utilities Bottom Sheet: full-viewport transparent dialog shell prevents Android WebView top-layer collapse */}
      <dialog
        ref={moreDialogRef}
        aria-labelledby={moreSheetTitleId}
        {...moreDialogProps}
        className="fixed top-0 right-0 bottom-0 left-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-zinc-900 dark:text-zinc-100"
      >
        {isMoreMenuOpen && (
          <div
            data-testid="more-sheet-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) closeMoreMenu();
            }}
            className="flex h-full w-full flex-col justify-end"
          >
            <div className="pb-safe max-h-[85%] w-full overflow-y-auto rounded-t-3xl border-t border-stone-200/90 bg-[#faf9f6] px-5 pt-2.5 shadow-2xl sm:mx-auto sm:max-w-lg sm:border-x dark:border-zinc-800 dark:bg-[#111318]">
              <div
                aria-hidden="true"
                className="mx-auto mb-3 h-1 w-10 rounded-full bg-stone-300 dark:bg-zinc-700"
              />
              <div className="mb-4 flex items-center justify-between">
                <h2 id={moreSheetTitleId} className="text-base font-extrabold tracking-tight">
                  빠른 메뉴 · 외관 설정
                </h2>
                <button
                  type="button"
                  onClick={closeMoreMenu}
                  aria-label="더보기 창 닫기"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-stone-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-3 pb-2">
                {onSelectThemeMode && (
                  <div className="rounded-2xl border border-stone-200/90 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
                    <p className="mb-2 text-xs font-bold text-stone-600 dark:text-zinc-400">
                      외관 모드
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {THEME_MODE_OPTIONS.map((mode) => {
                        const active = themeMode === mode.id;
                        const ModeIcon =
                          mode.id === 'light' ? Sun : mode.id === 'dark' ? Moon : Monitor;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              void onSelectThemeMode(mode.id);
                              closeMoreMenu();
                            }}
                            className={cn(
                              'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition-colors',
                              active
                                ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                                : 'border-stone-200 bg-stone-50 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200'
                            )}
                          >
                            <ModeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{mode.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <Link
                  href="/admin"
                  onClick={closeMoreMenu}
                  className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-stone-200/90 bg-white px-4 py-3 text-sm font-semibold text-zinc-900 transition-colors hover:border-indigo-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <Settings2
                    className="h-4.5 w-4.5 text-indigo-600 dark:text-indigo-400"
                    aria-hidden="true"
                  />
                  <span>관리자 대시보드 (Top 30 · 제외 필터 · 컬러 테마)</span>
                </Link>

                {canInstallPwa && onInstallPwa && (
                  <button
                    type="button"
                    onClick={() => {
                      closeMoreMenu();
                      onInstallPwa();
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-emerald-200/90 bg-emerald-50/80 px-4 py-3 text-sm font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200"
                  >
                    <Download className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                    <span>홈 화면에 앱 설치</span>
                  </button>
                )}

                {currentUser && (
                  <div className="space-y-2 rounded-2xl border border-stone-200/90 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-900">
                    <div className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-200">
                      <User
                        className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-bold">{currentUser.username}</p>
                        <p className="truncate text-[11px] text-stone-500 dark:text-zinc-400">
                          {currentUser.email}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeMoreMenu();
                        onLogout?.();
                      }}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-stone-200/90 bg-stone-50 px-4 py-2 text-sm font-semibold text-zinc-700 transition-colors hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
                    >
                      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>로그아웃</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
});
