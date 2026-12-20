'use client';

import {
  Ban,
  Bookmark,
  CheckCircle2,
  Clock,
  ExternalLink,
  FilterX,
  Heart,
  Sparkles,
} from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import type { ArticleCategory, RankedArticle } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import type { QuickExclusionInput } from '@/store/use-news-store';

export interface ArticleCardProps {
  article: RankedArticle;
  isLiked: boolean;
  isBookmarked: boolean;
  isRead: boolean;
  isHydrated: boolean;
  onArticleClick: (article: RankedArticle) => void;
  onToggleLike: (article: RankedArticle) => void;
  onToggleBookmark: (article: RankedArticle) => void;
  onDismissArticle: (article: RankedArticle, quickExclusion?: QuickExclusionInput) => void;
  onKeywordClick: (keyword: string) => void;
}

const CATEGORY_META: Record<ArticleCategory, { label: string; className: string }> = {
  tech: {
    label: '테크',
    className:
      'bg-sky-50 text-sky-800 ring-sky-200/80 dark:bg-sky-500/15 dark:text-sky-200 dark:ring-sky-400/25',
  },
  science: {
    label: '과학',
    className:
      'bg-emerald-50 text-emerald-800 ring-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/25',
  },
  math: {
    label: '수학',
    className:
      'bg-violet-50 text-violet-800 ring-violet-200/80 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-400/25',
  },
  personalized: {
    label: '맞춤',
    className:
      'bg-amber-50 text-amber-800 ring-amber-200/80 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/25',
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
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(trimmed);
  }

  return unique;
}

export function ArticleCard({
  article,
  isLiked,
  isBookmarked,
  isRead,
  isHydrated,
  onArticleClick,
  onToggleLike,
  onToggleBookmark,
  onDismissArticle,
  onKeywordClick,
}: ArticleCardProps) {
  const targetSelectId = useId();
  const phraseInputId = useId();

  const keywordOptions = useMemo(() => collectUniqueKeywords(article), [article]);
  const defaultTargetKeyword = keywordOptions[0] ?? '';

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
          className={`h-44 w-full object-cover sm:h-24 sm:w-36 ${
            safeUrl ? 'transition-transform duration-200 group-hover:scale-[1.02]' : ''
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
      className={`group rounded-2xl border p-5 transition-all hover:border-stone-300 hover:shadow-sm dark:hover:border-zinc-700 ${
        isRead
          ? 'border-stone-200/80 bg-zinc-50/80 shadow-none hover:bg-white dark:border-zinc-800/80 dark:bg-zinc-900/40 dark:hover:bg-zinc-900/70'
          : 'border-stone-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90'
      }`}
    >
      <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-stone-700 dark:text-zinc-300">
          {article.sourceLabel}
        </span>

        <span
          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${categoryMeta.className}`}
        >
          {categoryMeta.label}
        </span>

        <span className="inline-flex items-center rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
          {article.language === 'ko' ? 'KO' : 'EN'}
        </span>

        {article.originKeyword && (
          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            동적 수집: {article.originKeyword}
          </span>
        )}

        {isRead && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            조회됨
          </span>
        )}

        {relativeTime && (
          <span className="ml-auto inline-flex items-center gap-1 text-[11px] tabular-nums text-stone-500 dark:text-zinc-400">
            <Clock className="h-3 w-3" aria-hidden="true" />
            <time dateTime={article.publishedAt}>{relativeTime}</time>
          </span>
        )}
      </div>

      <div
        className={
          showThumbnail ? 'flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4' : undefined
        }
      >
        <div className={showThumbnail ? 'min-w-0 flex-1' : undefined}>
          <h3
            className={`text-[17px] leading-snug font-bold tracking-tight ${
              isRead ? 'text-zinc-500 dark:text-zinc-400' : 'text-zinc-900 dark:text-zinc-100'
            }`}
          >
            {safeUrl ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onArticleClick(article)}
                className="inline items-center gap-1 transition-colors hover:text-indigo-700 dark:hover:text-indigo-300"
              >
                <span>{article.title}</span>
                <ExternalLink
                  className="ml-1 inline-block h-3.5 w-3.5 align-baseline text-stone-400 transition-colors group-hover:text-indigo-500 dark:text-zinc-500 dark:group-hover:text-indigo-400"
                  aria-hidden="true"
                />
              </a>
            ) : (
              <span>{article.title}</span>
            )}
          </h3>

          {article.summary && (
            <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-stone-600 dark:text-zinc-400">
              {article.summary}
            </p>
          )}
        </div>

        {thumbnailImg &&
          (safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onArticleClick(article)}
              tabIndex={-1}
              aria-hidden="true"
              className="block w-full shrink-0 overflow-hidden rounded-lg bg-zinc-100 sm:w-36 dark:bg-zinc-800"
            >
              {thumbnailImg}
            </a>
          ) : (
            <div className="w-full shrink-0 overflow-hidden rounded-lg bg-zinc-100 sm:w-36 dark:bg-zinc-800">
              {thumbnailImg}
            </div>
          ))}
      </div>

      {keywordOptions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {keywordOptions.slice(0, 6).map((keyword) => {
            const matched = matchedNormalized.has(normalizeKeyword(keyword));
            return (
              <button
                key={normalizeKeyword(keyword)}
                type="button"
                onClick={() => onKeywordClick(keyword)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  matched
                    ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200 dark:bg-indigo-500/25 dark:text-indigo-200 dark:hover:bg-indigo-500/35'
                    : 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-stone-900 dark:bg-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-zinc-100'
                }`}
              >
                #{keyword}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-3 dark:border-zinc-800/80">
        <button
          type="button"
          aria-pressed={isLiked}
          onClick={() => onToggleLike(article)}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            isLiked
              ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:ring-rose-400/30'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <Heart className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`} aria-hidden="true" />
          <span>좋아요</span>
          <span className="tabular-nums text-[10px] opacity-75">+2.5</span>
        </button>

        <button
          type="button"
          aria-pressed={isBookmarked}
          onClick={() => onToggleBookmark(article)}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            isBookmarked
              ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/30'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <Bookmark
            className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`}
            aria-hidden="true"
          />
          <span>북마크</span>
          <span className="tabular-nums text-[10px] opacity-75">+2.5</span>
        </button>

        <button
          type="button"
          onClick={() => onDismissArticle(article)}
          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
          <span>관심 없음</span>
          <span className="tabular-nums text-[10px] opacity-75">-1.5</span>
        </button>

        <button
          type="button"
          aria-expanded={isExcludeOpen}
          onClick={handleToggleExclude}
          className={`ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            isExcludeOpen
              ? 'bg-stone-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
          }`}
        >
          <FilterX className="h-3.5 w-3.5" aria-hidden="true" />
          <span>문구 제외</span>
        </button>
      </div>

      {isExcludeOpen && (
        <form
          onSubmit={handleApplyExclusion}
          className="mt-3 flex flex-col gap-2.5 rounded-xl border border-stone-200 bg-stone-50 p-3 sm:flex-row sm:items-end dark:border-zinc-700/80 dark:bg-zinc-950/70"
        >
          <div className="sm:w-40">
            <label
              htmlFor={targetSelectId}
              className="mb-1 block text-[11px] font-semibold text-stone-600 dark:text-zinc-400"
            >
              대상 키워드
            </label>
            <select
              id={targetSelectId}
              value={targetKeyword}
              onChange={(e) => setTargetKeyword(e.target.value)}
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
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
              className="mb-1 block text-[11px] font-semibold text-stone-600 dark:text-zinc-400"
            >
              제외할 문구
            </label>
            <input
              id={phraseInputId}
              type="text"
              value={excludePhrase}
              onChange={(e) => setExcludePhrase(e.target.value)}
              placeholder="예: 주가, 광고, 속보"
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="submit"
              disabled={excludePhrase.trim().length === 0}
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
            >
              규칙 적용 & 숨기기
            </button>
            <button
              type="button"
              onClick={() => setIsExcludeOpen(false)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              취소
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
