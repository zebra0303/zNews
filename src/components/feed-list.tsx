'use client';

import { memo, useEffect, useState } from 'react';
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
  FeedSortOrder,
  OfflineArticleRecord,
  RankedArticle,
} from '@/domain/types';
import type { QuickExclusionInput } from '@/store/use-news-store';
import { ArticleCard } from './article-card';

const FEED_PAGE_SIZE = 25;

export interface FeedListProps {
  articles: RankedArticle[];
  sourceStatuses: DefaultFeedsResponse['sourceStatuses'] | null;
  isLoadingDefault: boolean;
  defaultError: string | null;
  selectedCategory: FeedCategoryFilter;
  selectedSortOrder?: FeedSortOrder;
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

const CATEGORY_HEADINGS: Record<FeedCategoryFilter, string> = {
  all: '오늘의 브리핑',
  personalized: '맞춤 추천 브리핑',
  general: '종합 뉴스',
  tech: '테크 브리핑',
  'science-math': '과학 · 수학',
  bookmarks: '저장한 북마크',
  offline: '오프라인 저장함',
};

function FeedSkeleton() {
  return (
    <div className="space-y-6" aria-label="기사 불러오는 중">
      <div className="animate-pulse border-b border-stone-200/90 pb-6 dark:border-zinc-800/80">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="space-y-3">
            <div className="h-4 w-36 rounded-full bg-stone-200 dark:bg-zinc-800" />
            <div className="h-7 w-full rounded-md bg-stone-200 dark:bg-zinc-800" />
            <div className="h-7 w-4/5 rounded-md bg-stone-200 dark:bg-zinc-800" />
            <div className="space-y-2 pt-1">
              <div className="h-3.5 w-full rounded bg-stone-200/70 dark:bg-zinc-800/70" />
              <div className="h-3.5 w-3/4 rounded bg-stone-200/70 dark:bg-zinc-800/70" />
            </div>
          </div>
          <div className="aspect-[16/10] w-full rounded-2xl bg-stone-200/80 dark:bg-zinc-800/80" />
        </div>
      </div>

      <div className="divide-y divide-stone-200/80 dark:divide-zinc-800/70">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="animate-pulse py-4">
            <div className="mb-2 flex gap-2">
              <div className="h-3.5 w-24 rounded bg-stone-200 dark:bg-zinc-800" />
              <div className="h-3.5 w-14 rounded bg-stone-200 dark:bg-zinc-800" />
            </div>
            <div className="h-5 w-4/5 rounded bg-stone-200 dark:bg-zinc-800" />
            <div className="mt-2.5 space-y-1.5">
              <div className="h-3.5 w-full rounded bg-stone-200/70 dark:bg-zinc-800/70" />
              <div className="h-3.5 w-2/3 rounded bg-stone-200/70 dark:bg-zinc-800/70" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export const FeedList = memo(function FeedList({
  articles,
  sourceStatuses,
  isLoadingDefault,
  defaultError,
  selectedCategory,
  selectedSortOrder = 'recommended',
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

  const failedSources = sourceStatuses
    ? (
        Object.entries(sourceStatuses) as Array<
          [keyof DefaultFeedsResponse['sourceStatuses'], { ok: boolean } | undefined]
        >
      )
        .filter(([, status]) => status !== undefined && !status.ok)
        .map(([key]) => SOURCE_LABELS[key])
    : [];

  // Show Lead Story Hero spotlight on primary feed views (not during search or utility views)
  const showLeadHero =
    displayedArticles.length > 0 &&
    !trimmedSearch &&
    selectedCategory !== 'bookmarks' &&
    selectedCategory !== 'offline';
  const heroArticle = showLeadHero ? displayedArticles[0] : null;
  const streamArticles = showLeadHero ? displayedArticles.slice(1) : displayedArticles;

  return (
    <section aria-label="뉴스 피드" className="min-w-0 space-y-4 [overflow-anchor:none]">
      {/* Subtle single-line editorial section bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/80 pb-2.5 dark:border-zinc-800/80">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 className="text-xs font-extrabold tracking-wider text-stone-500 uppercase dark:text-zinc-400">
            {trimmedSearch ? `"${trimmedSearch}" 검색 결과` : CATEGORY_HEADINGS[selectedCategory]}
          </h1>
          {!isLoadingDefault && (
            <span className="text-xs font-medium tabular-nums text-stone-400 dark:text-zinc-500">
              {articles.length}건
            </span>
          )}
        </div>

        {onBatchSaveOffline &&
          isOnline &&
          displayedArticles.length > 0 &&
          selectedCategory !== 'offline' && (
            <button
              type="button"
              disabled={isBatchSavingOffline}
              onClick={() => onBatchSaveOffline(displayedArticles)}
              title="현재 피드 상위 10개 기사를 오프라인 읽기용으로 저장"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-stone-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-600 transition-colors hover:border-sky-300 hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-sky-400/50 dark:hover:text-sky-300"
            >
              {isBatchSavingOffline ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>오프라인 저장</span>
            </button>
          )}
      </div>

      {activeKeywordFilter && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/80 px-3.5 py-2 text-xs sm:text-sm dark:border-indigo-400/30 dark:bg-indigo-500/15">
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
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white/80 px-6 py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          {selectedCategory === 'bookmarks' ? (
            <Bookmark
              className="mx-auto mb-3 h-8 w-8 text-stone-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          ) : selectedCategory === 'offline' ? (
            <BookOpen
              className="mx-auto mb-3 h-8 w-8 text-stone-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          ) : (
            <FilterX
              className="mx-auto mb-3 h-8 w-8 text-stone-400 dark:text-zinc-500"
              aria-hidden="true"
            />
          )}
          <h2 className="editorial-headline text-base font-bold text-zinc-900 dark:text-zinc-100">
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
          <p className="editorial-body mx-auto mt-1.5 max-w-md text-sm text-stone-500 dark:text-zinc-400">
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
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-zinc-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  새로고침
                </button>
              )}
          </div>
        </div>
      ) : (
        <div className="[overflow-anchor:none]">
          {heroArticle && (
            <div className="border-b border-stone-200/90 pb-6 dark:border-zinc-800/85">
              <ArticleCard
                key={heroArticle.id}
                article={heroArticle}
                variant="hero"
                heroBadgeLabel={
                  selectedSortOrder === 'latest'
                    ? 'Latest Lead'
                    : heroArticle.interestScore > 0
                      ? 'Top Briefing'
                      : 'Lead Story'
                }
                isLiked={likedIds.has(heroArticle.id)}
                isBookmarked={bookmarkedIds.has(heroArticle.id)}
                isRead={readIds.has(heroArticle.id)}
                isOfflineSaved={Boolean(offlineArticlesById[heroArticle.id])}
                isSavingOffline={savingOfflineIds?.has(heroArticle.id) ?? false}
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
            </div>
          )}

          {streamArticles.length > 0 && (
            <div className="divide-y divide-stone-200/85 [overflow-anchor:none] dark:divide-zinc-800/75">
              {streamArticles.map((article) => (
                <ArticleCard
                  key={article.id}
                  article={article}
                  variant="editorial"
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
            </div>
          )}

          {remainingCount > 0 && (
            <div className="flex justify-center border-t border-stone-200/80 pt-5 dark:border-zinc-800/75">
              <button
                type="button"
                onClick={() =>
                  setPagingState({
                    scopeKey: filterScopeKey,
                    visibleCount: visibleCount + FEED_PAGE_SIZE,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-stone-300 bg-white px-5 py-2 text-xs font-semibold text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:border-stone-400 hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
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
});
