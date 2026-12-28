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

  const renderThumbnail = (imgClassName: string, wrapperClassName: string) => {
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
          className={`${imgClassName} object-cover ${
            safeUrl ? 'transition-transform duration-300 group-hover:scale-[1.03]' : ''
          }`}
        />
      </>
    );

    if (safeUrl) {
      return (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleLinkClick}
          tabIndex={-1}
          aria-hidden="true"
          className={`block overflow-hidden bg-stone-100 ring-1 ring-inset ring-black/6 dark:bg-zinc-800/80 dark:ring-white/10 ${wrapperClassName}`}
        >
          {img}
        </a>
      );
    }

    return (
      <div
        className={`overflow-hidden bg-stone-100 ring-1 ring-inset ring-black/6 dark:bg-zinc-800/80 dark:ring-white/10 ${wrapperClassName}`}
      >
        {img}
      </div>
    );
  };

  const metadataRow = (
    <div className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      {isHero && (
        <span className="mr-1 inline-flex items-center gap-1 rounded-full border border-indigo-200/80 bg-indigo-50/90 px-2.5 py-0.5 text-[11px] font-bold tracking-tight text-indigo-700 dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span>{heroBadgeLabel}</span>
          {article.interestScore > 0 && (
            <span className="tabular-nums opacity-80">· {article.interestScore.toFixed(1)}</span>
          )}
        </span>
      )}

      <span className="max-w-[160px] truncate font-semibold text-zinc-700 sm:max-w-none dark:text-zinc-300">
        {article.sourceLabel}
      </span>

      <span aria-hidden="true" className="text-stone-300 dark:text-zinc-700">
        ·
      </span>

      <span className={`font-semibold ${categoryMeta.textClass}`}>{categoryMeta.label}</span>

      {article.language === 'en' && (
        <>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-700">
            ·
          </span>
          <span className="font-mono text-[11px] font-semibold text-stone-500 dark:text-zinc-400">
            EN
          </span>
        </>
      )}

      {relativeTime && (
        <>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-700">
            ·
          </span>
          <time
            dateTime={article.publishedAt}
            className="tabular-nums text-stone-500 dark:text-zinc-500"
          >
            {relativeTime}
          </time>
        </>
      )}

      {article.originKeyword && !isKeywordExpression(article.originKeyword) && (
        <span className="ml-0.5 inline-flex items-center gap-0.5 rounded-full bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
          {article.originKeyword}
        </span>
      )}

      {matchedExpressions.map((expr) => (
        <button
          key={normalizeKeyword(expr)}
          type="button"
          onClick={() => onKeywordClick(expr)}
          className="inline-flex max-w-[220px] items-center gap-1 truncate rounded-full border border-violet-200/80 bg-violet-500/10 px-2 py-0.5 text-[11px] font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 dark:border-violet-400/25 dark:bg-violet-400/15 dark:text-violet-200 dark:hover:bg-violet-400/25"
        >
          <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{expr}</span>
        </button>
      ))}

      {isOfflineSaved && (
        <span
          title="오프라인 저장됨"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400"
        >
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden="true" />
          <span>오프라인</span>
        </span>
      )}

      {isRead && (
        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>조회됨</span>
        </span>
      )}
    </div>
  );

  const headlineElement = (
    <h3
      className={cn(
        'editorial-headline tracking-[-0.018em]',
        isHero
          ? 'text-[1.25rem] leading-[1.32] font-extrabold sm:text-[1.45rem]'
          : 'text-[1rem] leading-[1.4] font-bold sm:text-[1.0625rem]',
        isRead ? 'text-stone-500 dark:text-zinc-400' : 'text-zinc-950 dark:text-zinc-50'
      )}
    >
      {safeUrl ? (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleLinkClick}
          className="inline transition-colors hover:text-indigo-600 dark:hover:text-indigo-300"
        >
          <span>{article.title}</span>
          <ExternalLink
            className="ml-1 inline-block h-3 w-3 align-baseline text-stone-400 opacity-70 transition-colors group-hover:text-indigo-500 group-hover:opacity-100 dark:text-zinc-500 dark:group-hover:text-indigo-400"
            aria-hidden="true"
          />
        </a>
      ) : (
        <span>{article.title}</span>
      )}
    </h3>
  );

  const summaryElement = displaySummary ? (
    <p
      className={cn(
        'editorial-body text-stone-600 dark:text-zinc-400',
        isHero
          ? 'mt-2.5 line-clamp-3 text-[0.9rem] leading-[1.68]'
          : 'mt-1.5 line-clamp-2 text-[0.84rem] leading-[1.6]'
      )}
    >
      {displaySummary}
    </p>
  ) : null;

  const tagsAndActionsBar = (
    <footer className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {keywordOptions.slice(0, 4).map((keyword) => {
          const matched = matchedNormalized.has(normalizeKeyword(keyword));
          return (
            <button
              key={normalizeKeyword(keyword)}
              type="button"
              onClick={() => onKeywordClick(keyword)}
              className={`rounded text-xs transition-colors ${
                matched
                  ? 'font-semibold text-indigo-700 hover:underline dark:text-indigo-300'
                  : 'font-medium text-stone-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              #{keyword}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-0.5 sm:opacity-80 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        <button
          type="button"
          aria-pressed={isLiked}
          title="좋아요 (+2.5)"
          onClick={() => onToggleLike(article)}
          className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
            isLiked
              ? 'bg-rose-500/10 font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
              : 'text-stone-500 hover:bg-stone-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>좋아요</span>
        </button>

        <button
          type="button"
          aria-pressed={isBookmarked}
          title="북마크 (+2.5)"
          onClick={() => onToggleBookmark(article)}
          className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
            isBookmarked
              ? 'bg-amber-500/12 font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
              : 'text-stone-500 hover:bg-stone-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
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
            className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              isOfflineSaved
                ? 'bg-sky-500/12 font-semibold text-sky-700 hover:bg-sky-500/20 dark:bg-sky-400/20 dark:text-sky-200 dark:hover:bg-sky-400/30'
                : 'text-stone-500 hover:bg-stone-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
            }`}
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

        <button
          type="button"
          title="관심 없음 (-1.5)"
          onClick={() => onDismissArticle(article)}
          className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-500 transition-colors hover:bg-stone-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">관심 없음</span>
        </button>

        <button
          type="button"
          aria-expanded={isExcludeOpen}
          title="문구 제외 규칙 추가"
          onClick={() => setIsExcludeOpen((prev) => !prev)}
          className={`inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
            isExcludeOpen
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-stone-500 hover:bg-stone-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only sm:not-sr-only">문구 제외</span>
        </button>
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
    return (
      <article
        data-read={isRead ? 'true' : 'false'}
        className={`group transition-opacity ${isRead ? 'opacity-80 hover:opacity-100' : ''}`}
      >
        <div
          className={
            showThumbnail
              ? 'grid grid-cols-1 items-center gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:gap-7'
              : 'border-l-2 border-indigo-500/75 py-1 pl-4 sm:pl-5 dark:border-indigo-400/70'
          }
        >
          {showThumbnail && (
            <div className="md:order-2">
              {renderThumbnail('aspect-[16/10] w-full', 'rounded-2xl shadow-xs')}
            </div>
          )}

          <div className="min-w-0 md:order-1">
            {metadataRow}
            {headlineElement}
            {summaryElement}
            {tagsAndActionsBar}
          </div>
        </div>
        {inlineExclusionForm}
      </article>
    );
  }

  return (
    <article
      data-read={isRead ? 'true' : 'false'}
      className={`group py-4 transition-opacity first:pt-2 ${
        isRead ? 'opacity-75 hover:opacity-100' : ''
      }`}
    >
      <div className={showThumbnail ? 'flex items-start gap-3.5 sm:gap-5' : undefined}>
        <div className={showThumbnail ? 'min-w-0 flex-1' : undefined}>
          {metadataRow}
          {headlineElement}
          {summaryElement}
        </div>

        {showThumbnail &&
          renderThumbnail('aspect-square w-20 sm:aspect-[4/3] sm:w-32', 'mt-1 shrink-0 rounded-xl')}
      </div>

      {tagsAndActionsBar}
      {inlineExclusionForm}
    </article>
  );
});
