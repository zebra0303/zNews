'use client';

import { Loader2, RefreshCw, Settings2, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import type { FeedCategoryFilter, FeedLanguageFilter } from '@/domain/types';

export interface HeaderBarProps {
  selectedCategory: FeedCategoryFilter;
  selectedLanguage: FeedLanguageFilter;
  bookmarkCount: number;
  interestCount: number;
  activeDynamicQueries: string[];
  isRefreshing: boolean;
  onSelectCategory: (category: FeedCategoryFilter) => void;
  onSelectLanguage: (language: FeedLanguageFilter) => void;
  onRefresh: () => void;
  onOpenMobileInterests: () => void;
}

const CATEGORY_OPTIONS: Array<{ value: FeedCategoryFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'personalized', label: '맞춤 추천' },
  { value: 'tech', label: '테크' },
  { value: 'science-math', label: '과학·수학' },
  { value: 'bookmarks', label: '북마크' },
];

const LANGUAGE_OPTIONS: Array<{ value: FeedLanguageFilter; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'ko', label: '한국어' },
  { value: 'en', label: 'English' },
];

function formatDynamicStatusText(queries: string[]): string {
  const preview = queries.slice(0, 2).join(', ');
  const extra = queries.length > 2 ? ` 외 ${queries.length - 2}개` : '';
  return `${preview}${extra} 최신 기사 검색 중...`;
}

export function HeaderBar({
  selectedCategory,
  selectedLanguage,
  bookmarkCount,
  interestCount,
  activeDynamicQueries,
  isRefreshing,
  onSelectCategory,
  onSelectLanguage,
  onRefresh,
  onOpenMobileInterests,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-stone-50/90 backdrop-blur-md dark:border-zinc-800/90 dark:bg-zinc-950/88">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="group flex shrink-0 items-center gap-2.5 rounded-lg"
              onClick={() => onSelectCategory('all')}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-black tracking-tighter text-white shadow-sm transition-transform group-hover:scale-105 dark:bg-indigo-500">
                z
              </span>
              <div className="leading-none">
                <span className="block text-lg font-extrabold tracking-tight text-stone-950 dark:text-white">
                  zNews
                </span>
                <span className="hidden text-[11px] font-medium text-stone-500 sm:block dark:text-zinc-400">
                  Tech · Science · Math
                </span>
              </div>
            </Link>

            {activeDynamicQueries.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="hidden max-w-xs items-center gap-1.5 truncate rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 md:inline-flex dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200"
              >
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-xs transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>새로고침</span>
            </button>

            <Link
              href="/admin"
              title="Top 30 / 필터 관리"
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 shadow-xs transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>관리자</span>
            </Link>

            <button
              type="button"
              onClick={onOpenMobileInterests}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 lg:hidden dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">관심사 ({interestCount})</span>
            </button>
          </div>
        </div>

        {activeDynamicQueries.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 md:hidden dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200"
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            <span className="truncate">{formatDynamicStatusText(activeDynamicQueries)}</span>
          </div>
        )}

        <div className="flex flex-col gap-2.5 border-t border-stone-200/70 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800/80">
          <nav
            aria-label="카테고리 필터"
            className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0"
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
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? 'bg-stone-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-stone-600 hover:bg-stone-200/70 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div
            role="group"
            aria-label="언어 필터"
            className="inline-flex w-fit shrink-0 items-center rounded-lg border border-stone-200 bg-stone-100 p-0.5 dark:border-zinc-700/80 dark:bg-zinc-900"
          >
            {LANGUAGE_OPTIONS.map((option) => {
              const active = selectedLanguage === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectLanguage(option.value)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-zinc-700 dark:text-white'
                      : 'text-stone-600 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </header>
  );
}
