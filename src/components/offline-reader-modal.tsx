'use client';

import { cn } from '@zebra/core';
import { BookOpen, Clock, Download, ExternalLink, Loader2, Trash2, WifiOff, X } from 'lucide-react';
import { useCallback, useId, useMemo, useState } from 'react';
import type { Article, OfflineArticleRecord } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import { useNativeDialog } from '@/hooks/use-native-dialog';

type ReaderFontSize = 'sm' | 'md' | 'lg';

const READER_FONT_STORAGE_KEY = 'znews_reader_font_size';

const FONT_SIZE_CLASSES: Record<ReaderFontSize, string> = {
  sm: 'text-[14px] leading-[1.75]',
  md: 'text-[15.5px] leading-[1.82]',
  lg: 'text-[17.5px] leading-[1.88]',
};

function readStoredFontSize(): ReaderFontSize {
  if (typeof window === 'undefined') return 'md';
  try {
    const raw = window.localStorage.getItem(READER_FONT_STORAGE_KEY);
    if (raw === 'sm' || raw === 'md' || raw === 'lg') return raw;
  } catch {
    // Ignore storage access failures in private browsing or restricted WebViews.
  }
  return 'md';
}

export interface OfflineReaderModalProps {
  article: Article | null;
  record: OfflineArticleRecord | null;
  isLoading: boolean;
  isOnline: boolean;
  onClose: () => void;
  onSaveOffline?: (article: Article) => void;
  onRemoveOffline?: (articleId: string) => void;
}

function formatPublishedDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toLocaleString('ko-KR', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OfflineReaderModal({
  article,
  record,
  isLoading,
  isOnline,
  onClose,
  onSaveOffline,
  onRemoveOffline,
}: OfflineReaderModalProps) {
  const titleId = useId();
  const [fontSize, setFontSize] = useState<ReaderFontSize>(readStoredFontSize);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const [readProgress, setReadProgress] = useState(0);
  const [prevArticleId, setPrevArticleId] = useState<string | null>(article?.id ?? null);

  if ((article?.id ?? null) !== prevArticleId) {
    setPrevArticleId(article?.id ?? null);
    setReadProgress(0);
  }

  const isOpen = article !== null;
  const { dialogRef, dialogProps } = useNativeDialog({
    isOpen,
    onDismiss: onClose,
  });

  // Persist reader font size preference locally across sessions
  const handleSelectFontSize = useCallback((size: ReaderFontSize) => {
    setFontSize(size);
    try {
      window.localStorage.setItem(READER_FONT_STORAGE_KEY, size);
    } catch {
      // Ignore storage failures.
    }
  }, []);

  const handleBodyScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) {
      setReadProgress(0);
      return;
    }
    const percent = Math.max(0, Math.min(100, Math.round((el.scrollTop / maxScroll) * 100)));
    setReadProgress(percent);
  }, []);

  const targetArticle = record?.article ?? article;
  const safeUrl = useMemo(
    () => (targetArticle ? sanitizeHttpUrl(targetArticle.url) : null),
    [targetArticle]
  );
  const rawImage = record?.imageUrl ?? targetArticle?.imageUrl;
  const safeImageUrl = useMemo(() => (rawImage ? sanitizeHttpUrl(rawImage) : null), [rawImage]);
  const showImage = Boolean(safeImageUrl && failedImageUrl !== safeImageUrl);

  const paragraphs = useMemo(() => {
    if (record && record.paragraphs.length > 0) {
      return record.paragraphs;
    }
    if (targetArticle?.summary.trim()) {
      return [targetArticle.summary.trim()];
    }
    return [];
  }, [record, targetArticle]);

  const publishedText = targetArticle ? formatPublishedDate(targetArticle.publishedAt) : '';
  const estimatedReadMinutes = useMemo(() => {
    const totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
    if (totalChars < 120) return null;
    return Math.max(1, Math.round(totalChars / 500));
  }, [paragraphs]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...dialogProps}
      className="fixed top-0 right-0 bottom-0 left-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden rounded-none border-0 bg-[#faf9f6] p-0 text-zinc-900 shadow-2xl sm:inset-auto sm:m-auto sm:h-auto sm:max-h-[90vh] sm:w-[min(95vw,45rem)] sm:rounded-2xl sm:border sm:border-stone-200/90 dark:bg-[#111318] dark:text-zinc-100 sm:dark:border-zinc-800"
    >
      {targetArticle && (
        <div className="flex h-full flex-col sm:max-h-[90vh]">
          {/* Sticky reader toolbar with compact mobile spacing and full-bleed edge support */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-200/90 bg-white/92 px-3.5 py-2.5 backdrop-blur-md sm:px-4 sm:py-3 dark:border-zinc-800 dark:bg-[#0b0c0f]/85">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/12 px-2 py-0.5 text-[11px] font-bold text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200">
                <BookOpen className="h-3 w-3" aria-hidden="true" />
                <span>리더</span>
              </span>
              {!isOnline && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  오프라인
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <div
                role="group"
                aria-label="글자 크기"
                className="inline-flex items-center rounded-lg border border-stone-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900"
              >
                {(
                  [
                    ['sm', '작게'],
                    ['md', '보통'],
                    ['lg', '크게'],
                  ] as const
                ).map(([size, label]) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={fontSize === size}
                    onClick={() => handleSelectFontSize(size)}
                    className={cn(
                      'min-h-7 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors',
                      fontSize === size
                        ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-stone-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {record && onRemoveOffline && (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveOffline(record.articleId);
                    onClose();
                  }}
                  title="오프라인 저장함에서 삭제"
                  aria-label="오프라인 저장함에서 삭제"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-rose-50 hover:text-rose-600 sm:h-8 sm:w-8 sm:rounded-lg dark:text-zinc-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="리더 닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-stone-200/70 hover:text-zinc-900 sm:h-8 sm:w-8 sm:rounded-lg dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X className="h-4.5 w-4.5 sm:h-4 sm:w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Reading progress indicator bar */}
          <div
            role="progressbar"
            aria-label="기사 읽기 진행률"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={readProgress}
            className="h-0.5 w-full shrink-0 bg-stone-200/80 dark:bg-zinc-800"
          >
            <div
              className="h-full bg-indigo-600 transition-[width] duration-150 dark:bg-indigo-400"
              style={{ width: `${readProgress}%` }}
            />
          </div>

          {/* Scrollable article content */}
          <div
            onScroll={handleBodyScroll}
            className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-6"
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-stone-600 dark:text-zinc-400">
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                {targetArticle.sourceLabel}
              </span>
              {record?.byline && (
                <>
                  <span>·</span>
                  <span>{record.byline}</span>
                </>
              )}
              {publishedText && (
                <>
                  <span>·</span>
                  <time dateTime={targetArticle.publishedAt}>{publishedText}</time>
                </>
              )}
              {estimatedReadMinutes && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="h-3 w-3" aria-hidden="true" />약 {estimatedReadMinutes}분 읽기
                  </span>
                </>
              )}
            </div>

            <h2
              id={titleId}
              className="editorial-headline text-xl leading-snug font-extrabold tracking-tight text-zinc-950 sm:text-2xl dark:text-white"
            >
              {targetArticle.title}
            </h2>

            {showImage && safeImageUrl && (
              <div className="mt-4 overflow-hidden rounded-xl bg-stone-100 ring-1 ring-inset ring-black/5 dark:bg-zinc-800 dark:ring-white/10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeImageUrl}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedImageUrl(safeImageUrl)}
                  className="max-h-72 w-full object-cover"
                />
              </div>
            )}

            {isLoading && !record ? (
              <div className="mt-6 flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-5 text-xs font-medium text-stone-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
                <span>기사 본문을 불러와 오프라인에 저장하는 중입니다...</span>
              </div>
            ) : (
              <>
                {(!record || record.fallbackOnly) && (
                  <div className="mt-4 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/10 dark:text-amber-200">
                    {!record && !isOnline
                      ? '오프라인 상태이며 본문이 미리 저장되지 않은 기사입니다. 저장된 요약만 표시됩니다.'
                      : '언론사 정책 또는 링크 구조상 본문 전체를 추출할 수 없어 요약본을 표시합니다.'}
                  </div>
                )}

                {paragraphs.length > 0 ? (
                  <div
                    className={cn(
                      'editorial-body mt-5 max-w-[65ch] space-y-4 font-sans tracking-[-0.01em] text-zinc-800 dark:text-zinc-200',
                      FONT_SIZE_CLASSES[fontSize]
                    )}
                  >
                    {paragraphs.map((paragraph, idx) => (
                      <p key={idx}>{paragraph}</p>
                    ))}
                  </div>
                ) : (
                  <p className="mt-6 text-sm text-stone-600 dark:text-zinc-400">
                    표시할 본문이나 요약 내용이 없습니다.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Footer actions with safe-area padding */}
          <div className="pb-safe flex shrink-0 items-center justify-between gap-2 border-t border-stone-200/90 bg-white/90 px-4 pt-3 sm:px-5 dark:border-zinc-800 dark:bg-[#0b0c0f]/85">
            {safeUrl && isOnline ? (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
              >
                <span>원문 기사 열기</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : (
              <span className="text-[11px] text-stone-600 dark:text-zinc-400">
                {record
                  ? `저장됨 · ${new Date(record.savedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`
                  : '오프라인 상태'}
              </span>
            )}

            <div className="flex items-center gap-2">
              {isOnline && (!record || record.fallbackOnly) && onSaveOffline && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => onSaveOffline(targetArticle)}
                  className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-100 disabled:opacity-50 dark:border-sky-400/30 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>오프라인 저장</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-9 rounded-xl bg-zinc-900 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
