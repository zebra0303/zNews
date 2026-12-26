'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bookmark,
  ChevronDown,
  Download,
  FilterX,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { isKeywordExpression } from '@/domain/keywords/query-expression';
import type {
  Article,
  DefaultFeedsResponse,
  FeedCategoryFilter,
  OfflineArticleRecord,
  RankedArticle,
} from '@/domain/types';
import type { QuickExclusionInput } from '@/store/use-news-store';
import { ArticleCard } from './article-card';
import { KeywordExpressionPreview } from './keyword-expression-preview';

const FEED_PAGE_SIZE = 25;

export interface FeedListProps {
  articles: RankedArticle[];
  sourceStatuses: DefaultFeedsResponse['sourceStatuses'] | null;
  isLoadingDefault: boolean;
  defaultError: string | null;
  selectedCategory: FeedCategoryFilter;
  activeKeywordFilter: string | null;
  searchQuery?: string;
  isHydrated: boolean;
  likedIds: Set<string>;
  bookmarkedIds: Set<string>;
  readIds: Set<string>;
  offlineArticlesById?: Record<string, OfflineArticleRecord>;
  savingOfflineIds?: Set<string>;
  isBatchSavingOffline?: boolean;
  isOnline?: boolean;
  onClearKeywordFilter: () => void;
  onSearchQueryChange?: (query: string) => void;
  onRetry: () => void;
  onReopenOnboarding: () => void;
  onArticleClick: (article: RankedArticle) => void;
  onToggleLike: (article: RankedArticle) => void;
  onToggleBookmark: (article: RankedArticle) => void;
  onDismissArticle: (article: RankedArticle, quickExclusion?: QuickExclusionInput) => void;
  onKeywordClick: (keyword: string) => void;
  onSaveOffline?: (article: RankedArticle) => void;
  onOpenOfflineReader?: (article: RankedArticle) => void;
  onBatchSaveOffline?: (articles: Article[]) => void;
  onEnrichArticles?: (articles: Article[]) => void;
}

const SOURCE_LABELS: Record<keyof DefaultFeedsResponse['sourceStatuses'], string> = {
  hn: 'Hacker News',
  arxiv: 'arXiv',
  quanta: 'Quanta',
  googleNewsKo: 'Google News KR 테크',
  googleNewsKoTop: 'Google News KR 종합',
  googleNewsEnTop: 'Google News Global 종합',
  koreanRss: '국내 언론사 RSS',
  globalRss: '글로벌 매체 RSS',
};

function FeedSkeleton() {
  return (
    <div className="space-y-4" aria-label="기사 불러오는 중">
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="mb-3 flex gap-2">
            <div className="h-4 w-20 rounded-full bg-zinc-200 dark:bg-zinc-800" />
            <div className="h-4 w-12 rounded-full bg-zinc-200 dark:bg-zinc-800" />
          </div>
          <div className="h-5 w-4/5 rounded-md bg-zinc-200 dark:bg-zinc-800" />
          <div className="mt-3 space-y-2">
            <div className="h-3.5 w-full rounded bg-zinc-100 dark:bg-zinc-800/70" />
            <div className="h-3.5 w-2/3 rounded bg-zinc-100 dark:bg-zinc-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function FeedList({
  articles,
  sourceStatuses,
  isLoadingDefault,
  defaultError,
  selectedCategory,
  activeKeywordFilter,
  searchQuery = '',
  isHydrated,
  likedIds,
  bookmarkedIds,
  readIds,
  offlineArticlesById = {},
  savingOfflineIds,
  isBatchSavingOffline = false,
  isOnline = true,
  onClearKeywordFilter,
  onSearchQueryChange,
  onRetry,
  onReopenOnboarding,
  onArticleClick,
  onToggleLike,
  onToggleBookmark,
  onDismissArticle,
  onKeywordClick,
  onSaveOffline,
  onOpenOfflineReader,
  onBatchSaveOffline,
  onEnrichArticles,
}: FeedListProps) {
  const searchInputId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const trimmedSearch = searchQuery.trim();
  const filterScopeKey = `${selectedCategory}::${activeKeywordFilter ?? ''}::${trimmedSearch}`;
  const [pagingState, setPagingState] = useState({
    scopeKey: filterScopeKey,
    visibleCount: FEED_PAGE_SIZE,
  });

  const visibleCount =
    pagingState.scopeKey === filterScopeKey ? pagingState.visibleCount : FEED_PAGE_SIZE;
  const displayedArticles = articles.slice(0, visibleCount);
  const remainingCount = Math.max(0, articles.length - displayedArticles.length);

  const displayedKey = displayedArticles.map((a) => a.id).join('|');
  useEffect(() => {
    if (!onEnrichArticles || displayedArticles.length === 0) return;
    onEnrichArticles(displayedArticles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedKey, onEnrichArticles]);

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

  const failedSources = sourceStatuses
    ? (
        Object.entries(sourceStatuses) as Array<
          [keyof DefaultFeedsResponse['sourceStatuses'], { ok: boolean } | undefined]
        >
      )
        .filter(([, status]) => status !== undefined && !status.ok)
        .map(([key]) => SOURCE_LABELS[key])
    : [];

  return (
    <section
      aria-label="뉴스 피드"
      className="min-w-0 space-y-2.5 sm:space-y-3 [overflow-anchor:none]"
    >
      {onSearchQueryChange && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <label htmlFor={searchInputId} className="sr-only">
                피드 내 기사 검색
              </label>
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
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
                placeholder="피드 내 검색 (제목·요약·언론사 · 조건식 | & - 지원 · 단축키 /)"
                className="w-full rounded-xl border border-zinc-200/90 bg-white py-2 pr-8 pl-8.5 text-xs text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.02)] placeholder:text-zinc-400 focus:border-indigo-500 focus:outline-none sm:text-[13px] dark:border-zinc-800/90 dark:bg-zinc-900/90 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  aria-label="검색어 지우기"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            {!isLoadingDefault && (
              <span className="shrink-0 rounded-lg bg-zinc-100 px-2.5 py-2 text-[11px] font-semibold tabular-nums text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
                {articles.length}건
              </span>
            )}
            {onBatchSaveOffline &&
              isOnline &&
              displayedArticles.length > 0 &&
              selectedCategory !== 'offline' && (
                <button
                  type="button"
                  disabled={isBatchSavingOffline}
                  onClick={() => onBatchSaveOffline(displayedArticles)}
                  title="현재 피드 상위 10개 기사를 오프라인 읽기용으로 저장"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200/90 bg-white px-2.5 py-2 text-[11px] font-semibold text-zinc-700 transition-colors hover:border-sky-300 hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-sky-400/50 dark:hover:text-sky-300"
                >
                  {isBatchSavingOffline ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">오프라인 저장</span>
                </button>
              )}
          </div>
          <KeywordExpressionPreview value={searchQuery} />
        </div>
      )}

      {activeKeywordFilter && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/90 px-3 py-2 text-xs sm:text-sm dark:border-indigo-400/30 dark:bg-indigo-500/15">
          <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-100">
            <Search
              className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300"
              aria-hidden="true"
            />
            <span>
              키워드 필터:{' '}
              <strong className="font-bold">
                {isKeywordExpression(activeKeywordFilter)
                  ? activeKeywordFilter
                  : `#${activeKeywordFilter}`}
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={onClearKeywordFilter}
            className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100 dark:bg-zinc-900 dark:text-indigo-200 dark:ring-indigo-400/40 dark:hover:bg-zinc-800"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            필터 해제
          </button>
        </div>
      )}

      {defaultError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>기본 피드를 불러오는 중 오류가 발생했습니다: {defaultError}</span>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800 dark:bg-rose-500 dark:hover:bg-rose-400"
          >
            다시 시도
          </button>
        </div>
      )}

      {failedSources.length > 0 && !defaultError && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            일부 피드 응답 지연으로 나머지 소스를 우선 표시합니다: {failedSources.join(', ')}
          </span>
        </div>
      )}

      {isLoadingDefault && articles.length === 0 ? (
        <FeedSkeleton />
      ) : articles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-12 text-center dark:border-zinc-700 dark:bg-zinc-900/60">
          {selectedCategory === 'bookmarks' ? (
            <Bookmark
              className="mx-auto mb-3 h-8 w-8 text-zinc-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          ) : selectedCategory === 'offline' ? (
            <BookOpen
              className="mx-auto mb-3 h-8 w-8 text-zinc-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          ) : (
            <FilterX
              className="mx-auto mb-3 h-8 w-8 text-zinc-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          )}
          <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
            {trimmedSearch
              ? `"${trimmedSearch}"와 일치하는 기사가 없습니다`
              : selectedCategory === 'bookmarks'
                ? '저장한 북마크가 아직 없습니다'
                : selectedCategory === 'offline'
                  ? '오프라인 저장함에 보관된 기사가 없습니다'
                  : activeKeywordFilter
                    ? '선택한 키워드와 일치하는 기사가 없습니다'
                    : selectedCategory === 'personalized'
                      ? '아직 맞춤 추천 기사가 없습니다'
                      : '표시할 기사가 없습니다'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
            {trimmedSearch
              ? '다른 검색어를 입력하거나 검색어를 지워 전체 피드를 확인해 보세요.'
              : selectedCategory === 'bookmarks'
                ? '마음에 드는 기사에서 북마크 버튼을 눌러 나중에 다시 읽어 보세요.'
                : selectedCategory === 'offline'
                  ? '기사 카드의 저장 버튼이나 상단 오프라인 저장을 누르면 네트워크가 없어도 본문을 읽을 수 있습니다.'
                  : activeKeywordFilter
                    ? '필터를 해제하면 전체 최신 피드를 다시 확인할 수 있습니다.'
                    : selectedCategory === 'personalized'
                      ? '관심 키워드를 추가하거나 기사를 클릭·좋아요하면 맞춤 추천이 바로 채워집니다.'
                      : '잠시 후 새로고침하거나 언어·카테고리 필터를 변경해 보세요.'}
          </p>
          <div className="mt-5 flex justify-center gap-2">
            {trimmedSearch && onSearchQueryChange && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
              >
                검색어 지우기
              </button>
            )}
            {activeKeywordFilter && (
              <button
                type="button"
                onClick={onClearKeywordFilter}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
              >
                필터 해제
              </button>
            )}
            {!trimmedSearch && selectedCategory === 'personalized' && (
              <button
                type="button"
                onClick={onReopenOnboarding}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                관심 키워드 설정
              </button>
            )}
            {!trimmedSearch &&
              !activeKeywordFilter &&
              selectedCategory !== 'bookmarks' &&
              selectedCategory !== 'offline' &&
              selectedCategory !== 'personalized' && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  새로고침
                </button>
              )}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 sm:space-y-3 [overflow-anchor:none]">
          {displayedArticles.map((article) => (
            <ArticleCard
              key={article.id}
              article={article}
              isLiked={likedIds.has(article.id)}
              isBookmarked={bookmarkedIds.has(article.id)}
              isRead={readIds.has(article.id)}
              isOfflineSaved={Boolean(offlineArticlesById[article.id])}
              isSavingOffline={savingOfflineIds?.has(article.id) ?? false}
              isOnline={isOnline}
              isHydrated={isHydrated}
              onArticleClick={onArticleClick}
              onToggleLike={onToggleLike}
              onToggleBookmark={onToggleBookmark}
              onDismissArticle={onDismissArticle}
              onKeywordClick={onKeywordClick}
              onSaveOffline={onSaveOffline}
              onOpenOfflineReader={onOpenOfflineReader}
            />
          ))}
          {remainingCount > 0 && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() =>
                  setPagingState({
                    scopeKey: filterScopeKey,
                    visibleCount: visibleCount + FEED_PAGE_SIZE,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-5 py-2.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <ChevronDown className="h-4 w-4" aria-hidden="true" />더 보기 (남은 {remainingCount}
                건)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
