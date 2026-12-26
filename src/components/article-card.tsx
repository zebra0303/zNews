'use client';

import {
  Ban,
  BookOpen,
  Bookmark,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FilterX,
  Heart,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { isKeywordExpression } from '@/domain/keywords/query-expression';
import type { ArticleCategory, RankedArticle } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import type { QuickExclusionInput } from '@/store/use-news-store';

export interface ArticleCardProps {
  article: RankedArticle;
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

const CATEGORY_META: Record<ArticleCategory, { label: string; className: string }> = {
  general: {
    label: '종합',
    className: 'bg-zinc-500/10 text-zinc-700 dark:bg-zinc-400/15 dark:text-zinc-300',
  },
  tech: {
    label: '테크',
    className: 'bg-sky-500/10 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  },
  science: {
    label: '과학',
    className: 'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300',
  },
  math: {
    label: '수학',
    className: 'bg-violet-500/10 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300',
  },
  personalized: {
    label: '맞춤',
    className: 'bg-amber-500/10 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
  },
};

function formatRelativeTime(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) {
    return '';
  }
  const diffMs = Math.max(0, Date.now() - parsed);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}일 전`;
  return new Date(parsed).toISOString().slice(0, 10);
}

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

export function ArticleCard({
  article,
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
  const targetSelectId = useId();
  const phraseInputId = useId();

  const keywordOptions = useMemo(() => collectUniqueKeywords(article), [article]);
  const matchedExpressions = useMemo(() => collectMatchedExpressions(article), [article]);
  const defaultTargetKeyword = keywordOptions[0] ?? matchedExpressions[0] ?? '';

  const [isExcludeOpen, setIsExcludeOpen] = useState(false);
  const [targetKeyword, setTargetKeyword] = useState(defaultTargetKeyword);
  const [excludePhrase, setExcludePhrase] = useState('');

  const matchedNormalized = useMemo(
    () => new Set(article.matchedKeywords.map((kw) => normalizeKeyword(kw))),
    [article.matchedKeywords]
  );

  const safeUrl = useMemo(() => sanitizeHttpUrl(article.url), [article.url]);
  const safeImageUrl = useMemo(
    () => (article.imageUrl ? sanitizeHttpUrl(article.imageUrl) : null),
    [article.imageUrl]
  );
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const showThumbnail = Boolean(safeImageUrl && failedImageUrl !== safeImageUrl);
  const displaySummary = useMemo(
    () => (isRedundantSummary(article.summary, article.title) ? '' : article.summary.trim()),
    [article.summary, article.title]
  );
  const categoryMeta = CATEGORY_META[article.category];
  const relativeTime = isHydrated ? formatRelativeTime(article.publishedAt) : '';

  const thumbnailImg =
    showThumbnail && safeImageUrl ? (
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
          className={`aspect-square w-20 object-cover sm:aspect-[4/3] sm:w-28 ${
            safeUrl ? 'transition-transform duration-200 group-hover:scale-[1.03]' : ''
          }`}
        />
      </>
    ) : null;

  const handleToggleExclude = () => {
    setIsExcludeOpen((prev) => {
      const next = !prev;
      if (next) {
        setTargetKeyword(defaultTargetKeyword);
        setExcludePhrase('');
      }
      return next;
    });
  };

  const handleApplyExclusion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedPhrase = excludePhrase.trim();
    if (!trimmedPhrase) return;

    const trimmedTarget = targetKeyword.trim();
    onDismissArticle(article, {
      targetKeyword: trimmedTarget || undefined,
      targetDisplayLabel: trimmedTarget || undefined,
      excludePhrase: trimmedPhrase,
    });
    setIsExcludeOpen(false);
    setExcludePhrase('');
  };

  return (
    <article
      data-read={isRead ? 'true' : 'false'}
      className={`@container group rounded-xl border px-3.5 py-3 transition-all sm:px-4 sm:py-3.5 ${
        isRead
          ? 'border-zinc-200/70 bg-zinc-50/70 hover:bg-white dark:border-zinc-800/60 dark:bg-zinc-900/35 dark:hover:bg-zinc-900/65'
          : 'border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-zinc-300 hover:shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/90 dark:hover:border-zinc-700'
      }`}
    >
      {/* Compact single-line metadata row */}
      <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="max-w-[140px] truncate font-semibold text-zinc-700 sm:max-w-none dark:text-zinc-300">
          {article.sourceLabel}
        </span>

        <span
          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${categoryMeta.className}`}
        >
          {categoryMeta.label}
        </span>

        <span className="inline-flex items-center rounded bg-zinc-100 px-1 py-0.5 text-[10px] font-bold tracking-wide text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
          {article.language === 'ko' ? 'KO' : 'EN'}
        </span>

        {article.originKeyword && !isKeywordExpression(article.originKeyword) && (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
            <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
            {article.originKeyword}
          </span>
        )}

        {matchedExpressions.map((expr) => (
          <button
            key={normalizeKeyword(expr)}
            type="button"
            onClick={() => onKeywordClick(expr)}
            className="inline-flex max-w-[220px] items-center gap-0.5 truncate rounded-md bg-violet-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 dark:bg-violet-400/20 dark:text-violet-200 dark:hover:bg-violet-400/30"
          >
            <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{expr}</span>
          </button>
        ))}

        {isOfflineSaved && (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-400/20 dark:text-sky-300">
            <BookOpen className="h-2.5 w-2.5" aria-hidden="true" />
            오프라인
          </span>
        )}

        {isRead && (
          <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
            조회됨
          </span>
        )}

        {relativeTime && (
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
            <Clock className="h-3 w-3" aria-hidden="true" />
            <time dateTime={article.publishedAt}>{relativeTime}</time>
          </span>
        )}
      </div>

      {/* Main content row: side-by-side thumbnail on BOTH mobile & desktop to maximize vertical density */}
      <div className={showThumbnail ? 'flex items-start gap-3 sm:gap-4' : undefined}>
        <div className={showThumbnail ? 'min-w-0 flex-1' : undefined}>
          <h3
            className={`text-[15px] leading-[1.38] font-bold tracking-[-0.01em] sm:text-[16px] ${
              isRead ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-950 dark:text-zinc-50'
            }`}
          >
            {safeUrl ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  if (!isOnline && onOpenOfflineReader) {
                    event.preventDefault();
                    onArticleClick(article);
                    onOpenOfflineReader(article);
                    return;
                  }
                  onArticleClick(article);
                }}
                className="inline transition-colors hover:text-indigo-600 dark:hover:text-indigo-300"
              >
                <span>{article.title}</span>
                <ExternalLink
                  className="ml-1 inline-block h-3 w-3 align-baseline text-zinc-400 transition-colors group-hover:text-indigo-500 dark:text-zinc-500 dark:group-hover:text-indigo-400"
                  aria-hidden="true"
                />
              </a>
            ) : (
              <span>{article.title}</span>
            )}
          </h3>

          {displaySummary && (
            <p className="mt-1 line-clamp-2 text-[13px] leading-[1.5] text-zinc-600 dark:text-zinc-400">
              {displaySummary}
            </p>
          )}
        </div>

        {thumbnailImg &&
          (safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!isOnline && onOpenOfflineReader) {
                  event.preventDefault();
                  onArticleClick(article);
                  onOpenOfflineReader(article);
                  return;
                }
                onArticleClick(article);
              }}
              tabIndex={-1}
              aria-hidden="true"
              className="block shrink-0 overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-inset ring-black/5 dark:bg-zinc-800 dark:ring-white/10"
            >
              {thumbnailImg}
            </a>
          ) : (
            <div className="shrink-0 overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-inset ring-black/5 dark:bg-zinc-800 dark:ring-white/10">
              {thumbnailImg}
            </div>
          ))}
      </div>

      {/* Compact keyword pills */}
      {keywordOptions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {keywordOptions.slice(0, 6).map((keyword) => {
            const matched = matchedNormalized.has(normalizeKeyword(keyword));
            return (
              <button
                key={normalizeKeyword(keyword)}
                type="button"
                onClick={() => onKeywordClick(keyword)}
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                  matched
                    ? 'bg-indigo-500/12 text-indigo-700 hover:bg-indigo-500/20 dark:bg-indigo-400/20 dark:text-indigo-200 dark:hover:bg-indigo-400/30'
                    : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-900 dark:bg-zinc-800/90 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100'
                }`}
              >
                #{keyword}
              </button>
            );
          })}
        </div>
      )}

      {/* Sleek compact action bar */}
      <footer className="mt-2.5 flex items-center gap-1 border-t border-zinc-100 pt-2 dark:border-zinc-800/70">
        <button
          type="button"
          aria-pressed={isLiked}
          onClick={() => onToggleLike(article)}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors sm:text-xs ${
            isLiked
              ? 'bg-rose-500/10 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
              : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>좋아요</span>
          <span className="hidden tabular-nums text-[10px] opacity-70 sm:inline">+2.5</span>
        </button>

        <button
          type="button"
          aria-pressed={isBookmarked}
          onClick={() => onToggleBookmark(article)}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors sm:text-xs ${
            isBookmarked
              ? 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
              : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <Bookmark
            className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`}
            aria-hidden="true"
          />
          <span>북마크</span>
          <span className="hidden tabular-nums text-[10px] opacity-70 sm:inline">+2.5</span>
        </button>

        <button
          type="button"
          onClick={() => onDismissArticle(article)}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:text-xs dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          <span>관심 없음</span>
          <span className="hidden tabular-nums text-[10px] opacity-70 sm:inline">-1.5</span>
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
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:text-xs ${
              isOfflineSaved
                ? 'bg-sky-500/12 text-sky-700 hover:bg-sky-500/20 dark:bg-sky-400/20 dark:text-sky-200 dark:hover:bg-sky-400/30'
                : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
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
          aria-expanded={isExcludeOpen}
          onClick={handleToggleExclude}
          className={`ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors sm:text-xs ${
            isExcludeOpen
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
          <span>문구 제외</span>
        </button>
      </footer>

      {isExcludeOpen && (
        <form
          onSubmit={handleApplyExclusion}
          className="mt-2.5 flex flex-col gap-2 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 sm:flex-row sm:items-end dark:border-zinc-700/80 dark:bg-zinc-950/70"
        >
          <div className="sm:w-36">
            <label
              htmlFor={targetSelectId}
              className="mb-1 block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400"
            >
              대상 키워드
            </label>
            <select
              id={targetSelectId}
              value={targetKeyword}
              onChange={(e) => setTargetKeyword(e.target.value)}
              className="w-full rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            >
              {keywordOptions.map((kw) => (
                <option key={normalizeKeyword(kw)} value={kw}>
                  {kw}
                </option>
              ))}
              <option value="">전체 기사</option>
            </select>
          </div>

          <div className="min-w-0 flex-1">
            <label
              htmlFor={phraseInputId}
              className="mb-1 block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400"
            >
              제외할 문구
            </label>
            <input
              id={phraseInputId}
              type="text"
              value={excludePhrase}
              onChange={(e) => setExcludePhrase(e.target.value)}
              placeholder="예: 주가, 광고, 속보"
              className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="submit"
              disabled={excludePhrase.trim().length === 0}
              className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
            >
              규칙 적용 & 숨기기
            </button>
            <button
              type="button"
              onClick={() => setIsExcludeOpen(false)}
              className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              취소
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
