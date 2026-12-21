'use client';

import { Loader2, Lock, LogOut, RefreshCw, Settings2, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import type { FeedCategoryFilter, FeedLanguageFilter, FeedSortOrder } from '@/domain/types';

export interface HeaderBarProps {
  selectedCategory: FeedCategoryFilter;
  selectedLanguage: FeedLanguageFilter;
  selectedSortOrder: FeedSortOrder;
  bookmarkCount: number;
  interestCount: number;
  activeDynamicQueries: string[];
  isRefreshing: boolean;
  onSelectCategory: (category: FeedCategoryFilter) => void;
  onSelectLanguage: (language: FeedLanguageFilter) => void;
  onSelectSortOrder: (sortOrder: FeedSortOrder) => void;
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

export function HeaderBar({
  selectedCategory,
  selectedLanguage,
  selectedSortOrder,
  bookmarkCount,
  interestCount,
  activeDynamicQueries,
  isRefreshing,
  onSelectCategory,
  onSelectLanguage,
  onSelectSortOrder,
  onRefresh,
  onOpenMobileInterests,
  authEnabled = false,
  isAuthenticated = true,
  onOpenLogin,
  onLogout,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/88 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-[#0b0b0e]/88">
      <div className="mx-auto max-w-[1380px] px-2.5 sm:px-5 lg:px-6">
        {/* Top bar: ultra-compact single row */}
        <div className="flex h-11 items-center justify-between gap-2 sm:h-12">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/"
              className="group flex shrink-0 items-center gap-2 rounded-lg"
              onClick={() => onSelectCategory('all')}
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-black tracking-tighter text-white shadow-xs transition-transform group-hover:scale-105 dark:from-indigo-500 dark:to-violet-500">
                z
              </span>
              <div className="flex items-baseline gap-1.5 leading-none">
                <span className="text-[15px] font-extrabold tracking-tight text-zinc-950 sm:text-base dark:text-white">
                  zNews
                </span>
                <span className="hidden text-[11px] font-medium text-zinc-400 sm:inline dark:text-zinc-500">
                  Personal AI News
                </span>
              </div>
            </Link>

            {activeDynamicQueries.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="hidden max-w-xs items-center gap-1.5 truncate rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 md:inline-flex dark:border-indigo-400/25 dark:bg-indigo-500/15 dark:text-indigo-200"
              >
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              title="새로고침"
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-zinc-200/90 bg-zinc-50 px-2 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-55 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">새로고침</span>
            </button>

            <Link
              href="/admin"
              title="Top 30 / 필터 관리"
              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-zinc-200/90 bg-zinc-50 px-2 text-xs font-semibold text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>관리자</span>
            </Link>

            {authEnabled &&
              (!isAuthenticated ? (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  title="관리자 로그인"
                  className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 sm:px-2.5 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>로그인</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  title="로그아웃"
                  className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-zinc-200/90 bg-zinc-50 px-2 text-xs font-semibold text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:px-2.5 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">로그아웃</span>
                </button>
              ))}

            <button
              type="button"
              onClick={onOpenMobileInterests}
              className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 lg:hidden dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">관심사 ({interestCount})</span>
            </button>
          </div>
        </div>

        {/* Mobile dynamic query status pill (only when active) */}
        {activeDynamicQueries.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="mb-1.5 flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 md:hidden dark:border-indigo-400/25 dark:bg-indigo-500/15 dark:text-indigo-200"
          >
            <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
          </div>
        )}

        {/* Compact single-row filter bar: categories + language switch */}
        <div className="flex items-center justify-between gap-2 border-t border-zinc-100 py-1.5 dark:border-zinc-800/70">
          <nav
            aria-label="카테고리 필터"
            className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          >
            {CATEGORY_OPTIONS.map((option) => {
              const active = selectedCategory === option.value;
              const label =
                option.value === 'bookmarks' ? `북마크 (${bookmarkCount})` : option.label;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectCategory(option.value)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums transition-all ${
                    active
                      ? 'bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <div
              role="group"
              aria-label="정렬 기준"
              className="inline-flex shrink-0 items-center rounded-full border border-zinc-200/90 bg-zinc-100/90 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              {SORT_OPTIONS.map((option) => {
                const active = selectedSortOrder === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectSortOrder(option.value)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition-all ${
                      active
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-white'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="언어 필터"
              className="inline-flex shrink-0 items-center rounded-full border border-zinc-200/90 bg-zinc-100/90 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              {LANGUAGE_OPTIONS.map((option) => {
                const active = selectedLanguage === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectLanguage(option.value)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition-all sm:px-2.5 ${
                      active
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-white'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
