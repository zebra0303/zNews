'use client';

import { cn } from '@zebra/core';
import {
  Download,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  WifiOff,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { memo, useEffect, useId, useRef } from 'react';
import type { FeedCategoryFilter, FeedLanguageFilter, FeedSortOrder } from '@/domain/types';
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
  onInstallPwa?: () => void;
  onSelectCategory: (category: FeedCategoryFilter) => void;
  onSelectLanguage: (language: FeedLanguageFilter) => void;
  onSelectSortOrder: (sortOrder: FeedSortOrder) => void;
  onSearchQueryChange?: (query: string) => void;
  onRefresh: () => void;
  onOpenMobileInterests: () => void;
  authEnabled?: boolean;
  isAuthenticated?: boolean;
  onOpenLogin?: () => void;
  onLogout?: () => void;
}

const CATEGORY_OPTIONS: Array<{ value: FeedCategoryFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'personalized', label: '맞춤 추천' },
  { value: 'general', label: '종합' },
  { value: 'tech', label: '테크' },
  { value: 'science-math', label: '과학·수학' },
  { value: 'bookmarks', label: '북마크' },
  { value: 'offline', label: '오프라인' },
];

const LANGUAGE_OPTIONS: Array<{ value: FeedLanguageFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'ko', label: '한국어' },
  { value: 'en', label: 'English' },
];

const SORT_OPTIONS: Array<{ value: FeedSortOrder; label: string }> = [
  { value: 'recommended', label: '추천순' },
  { value: 'latest', label: '최신순' },
];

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
  onInstallPwa,
  onSelectCategory,
  onSelectLanguage,
  onSelectSortOrder,
  onSearchQueryChange,
  onRefresh,
  onOpenMobileInterests,
  authEnabled = false,
  isAuthenticated = true,
  onOpenLogin,
  onLogout,
}: HeaderBarProps) {
  const searchInputId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [onSearchQueryChange]);

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-[#faf9f6]/92 backdrop-blur-xl dark:border-zinc-800/85 dark:bg-[#0b0c0f]/90">
      <div className="mx-auto max-w-[1320px] px-3.5 sm:px-6 lg:px-8">
        {/* Tier 1: Pin brand title and utility actions on row 1 across all viewports to avoid wasted header space */}
        <div
          data-testid="header-masthead-row"
          className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-2 py-2.5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:gap-x-3"
        >
          <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2.5">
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
                <span className="hidden text-[11px] font-medium tracking-wide text-stone-500 xl:inline dark:text-zinc-500">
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
            <div className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:mx-auto lg:w-full lg:max-w-md">
              <div className="relative">
                <label htmlFor={searchInputId} className="sr-only">
                  피드 내 기사 검색
                </label>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-stone-400 dark:text-zinc-500"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  id={searchInputId}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchQueryChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && searchQuery) {
                      e.preventDefault();
                      onSearchQueryChange('');
                    }
                  }}
                  placeholder="기사·조건식 검색 (| & - 지원)"
                  className="w-full rounded-full border border-stone-200/95 bg-white/95 py-1.5 pr-9 pl-8.5 text-xs text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.02)] placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => onSearchQueryChange('')}
                    aria-label="검색어 지우기"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-stone-400 transition-colors hover:bg-stone-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-stone-200/90 bg-stone-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-stone-400 md:inline-block dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-500"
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
            className="col-start-2 row-start-1 flex min-w-0 items-center justify-end gap-1 sm:gap-1.5 lg:col-start-3"
          >
            {canInstallPwa && onInstallPwa && (
              <button
                type="button"
                onClick={onInstallPwa}
                title="홈 화면에 앱으로 설치"
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-emerald-200/90 bg-emerald-50/90 px-2 py-1 text-xs font-semibold whitespace-nowrap text-emerald-700 transition-colors hover:bg-emerald-100 sm:px-2.5 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/25"
              >
                <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">앱 설치</span>
              </button>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing || !isOnline}
              title={isOnline ? '새로고침' : '오프라인 상태에서는 새로고침할 수 없습니다'}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2 py-1 text-xs font-medium whitespace-nowrap text-zinc-700 transition-colors hover:border-stone-300 hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="sr-only sm:not-sr-only">새로고침</span>
            </button>

            <Link
              href="/admin"
              title="Top 30 / 필터 관리"
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2 py-1 text-xs font-medium whitespace-nowrap text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only min-[420px]:not-sr-only">관리자</span>
            </Link>

            {authEnabled &&
              (!isAuthenticated ? (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  title="관리자 로그인"
                  className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2 py-1 text-xs font-semibold whitespace-nowrap text-indigo-700 transition-colors hover:bg-indigo-100 sm:px-2.5 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
                >
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sr-only min-[420px]:not-sr-only">로그인</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  title="로그아웃"
                  className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-stone-200/90 bg-white px-2 py-1 text-xs font-medium whitespace-nowrap text-zinc-600 transition-colors hover:bg-stone-50 hover:text-zinc-900 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">로그아웃</span>
                </button>
              ))}

            <button
              type="button"
              onClick={onOpenMobileInterests}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2 py-1 text-xs font-semibold whitespace-nowrap text-white shadow-xs transition-colors hover:bg-indigo-700 sm:px-2.5 lg:hidden dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">관심사 ({interestCount})</span>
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

        {/* Tier 2: Editorial underline category tabs + minimal sort/language switches */}
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 border-t border-stone-200/75 sm:flex-nowrap dark:border-zinc-800/75">
          <nav
            aria-label="카테고리 필터"
            className="no-scrollbar editorial-tab-fade flex w-full min-w-0 snap-x items-center gap-0.5 overflow-x-auto sm:w-auto sm:flex-1 sm:gap-1"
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
                    'relative shrink-0 snap-start px-2.5 py-2 text-xs tabular-nums transition-colors',
                    active
                      ? 'font-bold text-zinc-950 dark:text-white'
                      : 'font-medium text-stone-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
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

          <div className="flex w-full shrink-0 items-center justify-end gap-1.5 border-t border-stone-200/60 py-1.5 sm:w-auto sm:justify-start sm:border-t-0 sm:py-1 dark:border-zinc-800/60">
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
                        : 'text-stone-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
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
                        : 'text-stone-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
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
  );
});
