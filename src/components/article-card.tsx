'use client';

import { cn } from '@zebra/core';
import {
  Ban,
  BookOpen,
  Bookmark,
  CheckCircle2,
  Download,
  ExternalLink,
  FilterX,
  Heart,
  Loader2,
  MoreHorizontal,
  Sparkles,
} from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { formatRelativeTime } from '@/domain/format-date';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { isKeywordExpression } from '@/domain/keywords/query-expression';
import type { ArticleCategory, RankedArticle } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import type { QuickExclusionInput } from '@/store/use-news-store';
import { ArticleExcludeForm } from './article-exclude-form';

export interface ArticleCardProps {
  article: RankedArticle;
  variant?: 'hero' | 'editorial';
  heroBadgeLabel?: string;
  isLiked: boolean;
  isBookmarked: boolean;
  isRead: boolean;
  isOfflineSaved?: boolean;
  isSavingOffline?: boolean;
  isOnline?: boolean;
  isHydrated: boolean;
  onArticleClick: (article: RankedArticle) => void;
  onToggleLike: (article: RankedArticle) => void;
  onToggleBookmark: (article: RankedArticle) => void;
  onDismissArticle: (article: RankedArticle, quickExclusion?: QuickExclusionInput) => void;
  onKeywordClick: (keyword: string) => void;
  onSaveOffline?: (article: RankedArticle) => void;
  onOpenOfflineReader?: (article: RankedArticle) => void;
}

const CATEGORY_META: Record<ArticleCategory, { label: string; textClass: string }> = {
  general: {
    label: '종합',
    textClass: 'text-stone-600 dark:text-zinc-400',
  },
  economy: {
    label: '경제',
    textClass: 'text-teal-700 dark:text-teal-400',
  },
  world: {
    label: '세계',
    textClass: 'text-indigo-700 dark:text-indigo-400',
  },
  tech: {
    label: '테크',
    textClass: 'text-sky-700 dark:text-sky-400',
  },
  science: {
    label: '과학',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  math: {
    label: '수학',
    textClass: 'text-violet-700 dark:text-violet-400',
  },
  culture: {
    label: '문화',
    textClass: 'text-rose-700 dark:text-rose-400',
  },
  sports: {
    label: '스포츠',
    textClass: 'text-orange-700 dark:text-orange-400',
  },
  personalized: {
    label: '맞춤',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
};

function collectUniqueKeywords(article: RankedArticle): string[] {
  const candidates = [
    ...article.matchedKeywords,
    ...article.keywords,
    ...(article.originKeyword ? [article.originKeyword] : []),
  ];
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (isKeywordExpression(trimmed)) continue;
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(trimmed);
  }

  return unique;
}

function collectMatchedExpressions(article: RankedArticle): string[] {
  const candidates = [
    ...(article.originKeyword ? [article.originKeyword] : []),
    ...article.matchedKeywords,
  ];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!isKeywordExpression(trimmed)) continue;
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(trimmed);
  }

  return result;
}

function isRedundantSummary(summary: string | undefined, title: string): boolean {
  if (!summary) return true;
  const trimmed = summary.trim();
  if (!trimmed) return true;
  const normSummary = trimmed.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
  const normTitle = title.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
  return !normSummary || normSummary === normTitle;
}

export const ArticleCard = memo(function ArticleCard({
  article,
  variant = 'editorial',
  heroBadgeLabel = 'Top Briefing',
  isLiked,
  isBookmarked,
  isRead,
  isOfflineSaved = false,
  isSavingOffline = false,
  isOnline = true,
  isHydrated,
  onArticleClick,
  onToggleLike,
  onToggleBookmark,
  onDismissArticle,
  onKeywordClick,
  onSaveOffline,
  onOpenOfflineReader,
}: ArticleCardProps) {
  const isHero = variant === 'hero';
  const [isExcludeOpen, setIsExcludeOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  const keywordOptions = useMemo(() => collectUniqueKeywords(article), [article]);
  const matchedExpressions = useMemo(() => collectMatchedExpressions(article), [article]);
  const defaultTargetKeyword = keywordOptions[0] ?? matchedExpressions[0] ?? '';

  const matchedNormalized = useMemo(
    () => new Set(article.matchedKeywords.map((kw) => normalizeKeyword(kw))),
    [article.matchedKeywords]
  );

  const safeUrl = useMemo(() => sanitizeHttpUrl(article.url), [article.url]);
  const safeImageUrl = useMemo(
    () => (article.imageUrl ? sanitizeHttpUrl(article.imageUrl) : null),
    [article.imageUrl]
  );
  const showThumbnail = Boolean(safeImageUrl && failedImageUrl !== safeImageUrl);
  const displaySummary = useMemo(
    () => (isRedundantSummary(article.summary, article.title) ? '' : article.summary.trim()),
    [article.summary, article.title]
  );
  const categoryMeta = CATEGORY_META[article.category];
  const relativeTime = isHydrated ? formatRelativeTime(article.publishedAt) : '';

  const handleLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!isOnline && onOpenOfflineReader) {
      event.preventDefault();
      onArticleClick(article);
      onOpenOfflineReader(article);
      return;
    }
    onArticleClick(article);
  };

  const renderThumbnail = (
    imgClassName: string,
    wrapperClassName: string,
    overlayBadge?: React.ReactNode
  ) => {
    if (!showThumbnail || !safeImageUrl) return null;
    const img = (
      <>
        {/* Native <img> avoids configuring a wildcard next/image proxy for arbitrary external publisher domains. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={safeImageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedImageUrl(safeImageUrl)}
          className={cn(
            imgClassName,
            'object-cover',
            isRead && 'opacity-80',
            safeUrl && 'transition-transform duration-300 group-hover:scale-[1.03]'
          )}
        />
      </>
    );

    if (safeUrl) {
      return (
        <div className={cn('relative overflow-hidden', wrapperClassName)}>
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            tabIndex={-1}
            aria-hidden="true"
            className="block bg-stone-100 ring-1 ring-inset ring-black/6 dark:bg-zinc-800/80 dark:ring-white/10"
          >
            {img}
          </a>
          {overlayBadge}
        </div>
      );
    }

    return (
      <div
        className={cn(
          'relative overflow-hidden bg-stone-100 ring-1 ring-inset ring-black/6 dark:bg-zinc-800/80 dark:ring-white/10',
          wrapperClassName
        )}
      >
        {img}
        {overlayBadge}
      </div>
    );
  };

  const hasOriginPill = Boolean(
    article.originKeyword && !isKeywordExpression(article.originKeyword)
  );
  const hasSecondaryPills = hasOriginPill || matchedExpressions.length > 0;

  // Keep primary metadata strictly single-line with WCAG AA contrast so headlines start higher on mobile
  const metadataRow = (
    <div className="mb-1.5 space-y-1.5">
      {isHero && !showThumbnail && (
        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-bold tracking-tight text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span>{heroBadgeLabel}</span>
          {article.interestScore > 0 && (
            <span className="tabular-nums opacity-85">· {article.interestScore.toFixed(1)}</span>
          )}
        </span>
      )}

      <div className="flex items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap">
        <span className="min-w-0 truncate font-semibold text-zinc-700 dark:text-zinc-300">
          {article.sourceLabel}
        </span>

        <span aria-hidden="true" className="shrink-0 text-stone-400 dark:text-zinc-600">
          ·
        </span>

        <span className={cn('shrink-0 font-semibold', categoryMeta.textClass)}>
          {categoryMeta.label}
        </span>

        {article.language === 'en' && (
          <>
            <span aria-hidden="true" className="shrink-0 text-stone-400 dark:text-zinc-600">
              ·
            </span>
            <span className="shrink-0 font-mono text-[11px] font-semibold text-stone-600 dark:text-zinc-400">
              EN
            </span>
          </>
        )}

        {relativeTime && (
          <>
            <span aria-hidden="true" className="shrink-0 text-stone-400 dark:text-zinc-600">
              ·
            </span>
            <time
              dateTime={article.publishedAt}
              className="shrink-0 tabular-nums text-stone-600 dark:text-zinc-400"
            >
              {relativeTime}
            </time>
          </>
        )}

        {isOfflineSaved && (
          <span
            title="오프라인 저장됨"
            className="ml-0.5 inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-sky-700 dark:text-sky-400"
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden="true" />
            <span>오프라인</span>
          </span>
        )}

        {isRead && (
          <span className="ml-0.5 inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            <span>조회됨</span>
          </span>
        )}
      </div>

      {hasSecondaryPills && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
          {hasOriginPill && article.originKeyword && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              {article.originKeyword}
            </span>
          )}

          {matchedExpressions.map((expr) => (
            <button
              key={normalizeKeyword(expr)}
              type="button"
              onClick={() => onKeywordClick(expr)}
              className="inline-flex max-w-[240px] shrink-0 items-center gap-1 truncate rounded-full border border-violet-200/80 bg-violet-500/10 px-2 py-0.5 text-[11px] font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 dark:border-violet-400/25 dark:bg-violet-400/15 dark:text-violet-200 dark:hover:bg-violet-400/25"
            >
              <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{expr}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  // Stretched-link container makes both headline and summary comfortably tappable on mobile
  const storyBodyElement = (
    <div className="relative">
      <h3
        className={cn(
          'editorial-headline tracking-[-0.018em]',
          isHero
            ? 'text-[1.125rem] leading-[1.35] font-extrabold sm:text-[1.45rem] sm:leading-[1.32]'
            : 'text-[0.98rem] leading-[1.42] sm:text-[1.0625rem]',
          isRead
            ? 'font-semibold text-stone-600 dark:text-zinc-400'
            : 'font-bold text-zinc-950 dark:text-zinc-50'
        )}
      >
        {safeUrl ? (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLinkClick}
            className="inline transition-colors after:absolute after:inset-0 after:content-[''] hover:text-indigo-600 dark:hover:text-indigo-300"
          >
            <span>{article.title}</span>
            <ExternalLink
              className="ml-1 hidden h-3 w-3 align-baseline text-stone-400 opacity-0 transition-opacity group-hover:opacity-80 sm:inline-block dark:text-zinc-500"
              aria-hidden="true"
            />
          </a>
        ) : (
          <span>{article.title}</span>
        )}
      </h3>

      {displaySummary && (
        <p
          className={cn(
            'editorial-body text-stone-600 dark:text-zinc-400',
            isHero
              ? 'mt-2 line-clamp-2 text-[0.875rem] leading-[1.62] sm:mt-2.5 sm:line-clamp-3 sm:text-[0.9rem] sm:leading-[1.68]'
              : 'mt-1.5 line-clamp-2 text-[0.83rem] leading-[1.58]'
          )}
        >
          {displaySummary}
        </p>
      )}
    </div>
  );

  const visibleKeywords = keywordOptions.slice(0, 4);

  // Decouple horizontal keyword chips from the 3+1 action row for cleaner scanning & thumb ergonomics
  const tagsAndActionsBar = (
    <footer className="mt-2.5 space-y-2">
      {visibleKeywords.length > 0 && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
          {visibleKeywords.map((keyword) => {
            const matched = matchedNormalized.has(normalizeKeyword(keyword));
            return (
              <button
                key={normalizeKeyword(keyword)}
                type="button"
                onClick={() => onKeywordClick(keyword)}
                className={cn(
                  'inline-flex min-h-7 shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs transition-colors',
                  matched
                    ? 'bg-indigo-500/10 font-semibold text-indigo-700 hover:bg-indigo-500/18 dark:bg-indigo-400/15 dark:text-indigo-300'
                    : 'bg-stone-100/90 font-medium text-stone-600 hover:bg-stone-200/80 hover:text-zinc-900 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100'
                )}
              >
                #{keyword}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-0.5 sm:opacity-85 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <button
            type="button"
            aria-pressed={isLiked}
            title="좋아요 (+2.5)"
            onClick={() => onToggleLike(article)}
            className={cn(
              'inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-8 sm:rounded-lg sm:px-2',
              isLiked
                ? 'bg-rose-500/10 font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                : 'text-stone-600 hover:bg-stone-200/60 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
            )}
          >
            <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} aria-hidden="true" />
            <span>좋아요</span>
          </button>

          <button
            type="button"
            aria-pressed={isBookmarked}
            title="북마크 (+2.5)"
            onClick={() => onToggleBookmark(article)}
            className={cn(
              'inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-8 sm:rounded-lg sm:px-2',
              isBookmarked
                ? 'bg-amber-500/12 font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                : 'text-stone-600 hover:bg-stone-200/60 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
            )}
          >
            <Bookmark
              className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
            <span>북마크</span>
          </button>

          {onOpenOfflineReader && onSaveOffline && (
            <button
              type="button"
              disabled={!isOfflineSaved && (isSavingOffline || !isOnline)}
              onClick={() => {
                if (isOfflineSaved) {
                  onOpenOfflineReader(article);
                } else {
                  onSaveOffline(article);
                }
              }}
              title={
                isOfflineSaved
                  ? '저장된 본문 오프라인 리더로 읽기'
                  : '오프라인에서 읽을 수 있도록 본문 저장'
              }
              className={cn(
                'inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-8 sm:rounded-lg sm:px-2',
                isOfflineSaved
                  ? 'bg-sky-500/12 font-semibold text-sky-700 hover:bg-sky-500/20 dark:bg-sky-400/20 dark:text-sky-200 dark:hover:bg-sky-400/30'
                  : 'text-stone-600 hover:bg-stone-200/60 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
              )}
            >
              {isSavingOffline ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : isOfflineSaved ? (
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isOfflineSaved ? '리더' : '저장'}</span>
            </button>
          )}
        </div>

        {/* Mobile overflow trigger keeps cards at 3+1 actions while desktop shows inline controls */}
        <button
          type="button"
          aria-expanded={isMoreOpen}
          aria-label="기사 더보기"
          title="관심 없음 · 문구 제외"
          onClick={() => setIsMoreOpen((prev) => !prev)}
          className={cn(
            'inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors sm:hidden',
            isMoreOpen || isExcludeOpen
              ? 'bg-stone-200/90 text-zinc-900 dark:bg-zinc-800 dark:text-white'
              : 'text-stone-600 hover:bg-stone-200/60 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          )}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>

        <div
          className={cn(
            'items-center gap-1 sm:flex sm:gap-0.5 sm:opacity-85 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100',
            isMoreOpen
              ? 'flex w-full basis-full rounded-xl border border-stone-200/90 bg-stone-50/90 p-1.5 sm:w-auto sm:basis-auto sm:border-0 sm:bg-transparent sm:p-0 dark:border-zinc-800 dark:bg-zinc-900/80 sm:dark:bg-transparent'
              : 'hidden'
          )}
        >
          <button
            type="button"
            title="관심 없음 (-1.5)"
            onClick={() => {
              setIsMoreOpen(false);
              onDismissArticle(article);
            }}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-zinc-950 sm:min-h-8 sm:flex-none sm:px-2 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            <span>관심 없음</span>
          </button>

          <button
            type="button"
            aria-expanded={isExcludeOpen}
            title="문구 제외 규칙 추가"
            onClick={() => {
              setIsExcludeOpen((prev) => !prev);
              setIsMoreOpen(false);
            }}
            className={cn(
              'inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-8 sm:flex-none sm:px-2',
              isExcludeOpen
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-stone-600 hover:bg-stone-200/60 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
            )}
          >
            <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
            <span>문구 제외</span>
          </button>
        </div>
      </div>
    </footer>
  );

  const inlineExclusionForm = isExcludeOpen ? (
    <ArticleExcludeForm
      keywordOptions={keywordOptions}
      defaultTargetKeyword={defaultTargetKeyword}
      onApply={(quickExclusion) => {
        onDismissArticle(article, quickExclusion);
        setIsExcludeOpen(false);
      }}
      onCancel={() => setIsExcludeOpen(false)}
    />
  ) : null;

  if (isHero) {
    const heroOverlayBadge = (
      <span className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-zinc-950/75 px-2.5 py-1 text-[11px] font-bold tracking-tight text-white shadow-sm backdrop-blur-md">
        <Sparkles className="h-3 w-3 text-indigo-300" aria-hidden="true" />
        <span>{heroBadgeLabel}</span>
        {article.interestScore > 0 && (
          <span className="tabular-nums opacity-85">· {article.interestScore.toFixed(1)}</span>
        )}
      </span>
    );

    return (
      <article data-read={isRead ? 'true' : 'false'} className="group">
        <div
          className={
            showThumbnail
              ? 'grid grid-cols-1 items-center gap-3.5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:gap-7'
              : 'border-l-2 border-indigo-500/75 py-1 pl-4 sm:pl-5 dark:border-indigo-400/70'
          }
        >
          {showThumbnail && (
            <div className="md:order-2">
              {renderThumbnail(
                'aspect-[16/9] max-h-[176px] w-full sm:aspect-[16/10] sm:max-h-none',
                'rounded-2xl shadow-xs',
                heroOverlayBadge
              )}
            </div>
          )}

          <div className="min-w-0 md:order-1">
            {metadataRow}
            {storyBodyElement}
            {tagsAndActionsBar}
          </div>
        </div>
        {inlineExclusionForm}
      </article>
    );
  }

  return (
    <article data-read={isRead ? 'true' : 'false'} className="group py-3.5 first:pt-2 sm:py-4">
      <div className={showThumbnail ? 'flex items-start gap-3.5 sm:gap-5' : undefined}>
        <div className={showThumbnail ? 'min-w-0 flex-1' : undefined}>
          {metadataRow}
          {storyBodyElement}
        </div>

        {showThumbnail &&
          renderThumbnail(
            'aspect-square w-[82px] sm:aspect-[4/3] sm:w-32',
            'mt-0.5 shrink-0 rounded-xl'
          )}
      </div>

      {tagsAndActionsBar}
      {inlineExclusionForm}
    </article>
  );
});
