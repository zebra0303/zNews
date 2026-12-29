'use client';

import { Plus, Sparkles, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useId, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import { parseKeywordExpression } from '@/domain/keywords/query-expression';
import { useNativeDialog } from '@/hooks/use-native-dialog';
import { KeywordExpressionPreview, KeywordSyntaxHelp } from './keyword-expression-preview';

const MAX_KEYWORDS = 10;

const SUGGESTED_KEYWORDS = [
  '인공지능',
  '반도체',
  '부동산',
  '미국 증시',
  '환율',
  '국제 정세',
  '우주과학',
  'K-컬처',
  '프로야구',
  '프리미어리그',
] as const;

export interface OnboardingModalProps {
  isOpen: boolean;
  onComplete: (keywords: string[]) => void | Promise<void>;
  onDismiss: () => void | Promise<void>;
}

function splitKeywordInput(raw: string): string[] {
  return raw
    .split(/[,\n，]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function appendUniqueKeywords(
  current: string[],
  candidates: string[]
): { next: string[]; hitLimit: boolean; invalidError: string | null } {
  const seen = new Set(current.map((item) => normalizeKeyword(item)));
  const next = [...current];
  let hitLimit = false;
  let invalidError: string | null = null;

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    const parsed = parseKeywordExpression(trimmed);
    const norm = normalizeKeyword(trimmed);
    if (!parsed.valid || !norm) {
      if (!invalidError) {
        invalidError = parsed.error ?? '2글자 이상의 키워드를 입력해 주세요.';
      }
      continue;
    }
    if (seen.has(norm)) {
      continue;
    }
    if (next.length >= MAX_KEYWORDS) {
      hitLimit = true;
      break;
    }
    seen.add(norm);
    next.push(trimmed);
  }

  return { next, hitLimit, invalidError };
}

export function OnboardingModal({ isOpen, onComplete, onDismiss }: OnboardingModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();

  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setNotice(null);
      setIsSubmitting(false);
      setDraft('');
      setSelectedKeywords([]);
    }
  }

  const { dialogRef, dialogProps } = useNativeDialog({
    isOpen,
    onDismiss,
    canDismiss: !isSubmitting,
  });

  const commitDraft = () => {
    const candidates = splitKeywordInput(draft);
    if (candidates.length === 0) return;

    const { next, hitLimit, invalidError } = appendUniqueKeywords(selectedKeywords, candidates);
    setSelectedKeywords(next);
    if (!invalidError || next.length > selectedKeywords.length) {
      setDraft('');
    }

    if (hitLimit) {
      setNotice(`최대 ${MAX_KEYWORDS}개까지만 선택할 수 있습니다.`);
    } else if (invalidError) {
      setNotice(invalidError);
    } else {
      setNotice(null);
    }
  };

  const handleDraftKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      commitDraft();
    }
  };

  const handleToggleSuggestion = (suggestion: string) => {
    const targetNorm = normalizeKeyword(suggestion);
    const exists = selectedKeywords.some((item) => normalizeKeyword(item) === targetNorm);

    if (exists) {
      setSelectedKeywords((prev) => prev.filter((item) => normalizeKeyword(item) !== targetNorm));
      setNotice(null);
      return;
    }

    if (selectedKeywords.length >= MAX_KEYWORDS) {
      setNotice(`최대 ${MAX_KEYWORDS}개까지만 선택할 수 있습니다.`);
      return;
    }

    setSelectedKeywords((prev) => [...prev, suggestion]);
    setNotice(null);
  };

  const handleRemoveKeyword = (keyword: string) => {
    const targetNorm = normalizeKeyword(keyword);
    setSelectedKeywords((prev) => prev.filter((item) => normalizeKeyword(item) !== targetNorm));
    setNotice(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const pending = splitKeywordInput(draft);
    const finalKeywords =
      pending.length > 0 ? appendUniqueKeywords(selectedKeywords, pending).next : selectedKeywords;

    setIsSubmitting(true);
    try {
      await onComplete(finalKeywords);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSkip = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onDismiss();
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedSet = new Set(selectedKeywords.map((item) => normalizeKeyword(item)));

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      {...dialogProps}
      className="fixed top-0 right-0 bottom-0 left-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden border-0 bg-transparent p-0 text-zinc-900 dark:text-zinc-100"
    >
      {isOpen && (
        <div
          data-testid="onboarding-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !isSubmitting) {
              void handleSkip();
            }
          }}
          className="flex h-full w-full items-center justify-center p-3 pb-[max(0.75rem,var(--znews-app-bottom-inset,0px))] sm:p-4"
        >
          {/* Full-viewport transparent dialog shell prevents Android WebView top-layer height collapse */}
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex max-h-full w-full max-w-[36rem] flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-[#faf9f6] shadow-2xl dark:border-zinc-800 dark:bg-[#111318]"
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-stone-200 px-5 py-4 sm:px-6 sm:py-5 dark:border-zinc-800">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  맞춤 피드 초기 설정
                </div>
                <h2
                  id={titleId}
                  className="editorial-headline text-lg font-extrabold tracking-tight sm:text-xl"
                >
                  관심 키워드로 맞춤 뉴스 시작하기
                </h2>
                <p
                  id={descriptionId}
                  className="text-xs leading-relaxed text-stone-600 sm:text-sm dark:text-zinc-400"
                >
                  최대 10개까지 입력할 수 있습니다 (모두 채우지 않거나 건너뛰어도 됩니다). 입력한
                  키워드 위주의 최신 기사를 바로 불러옵니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleSkip()}
                aria-label="닫기"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor={inputId}
                    className="text-xs font-semibold uppercase tracking-wide text-stone-600 dark:text-zinc-400"
                  >
                    관심 키워드 입력 (쉼표로 여러 개 붙여넣기 가능)
                  </label>
                  <span className="text-xs font-semibold tabular-nums text-indigo-700 dark:text-indigo-300">
                    {selectedKeywords.length} / {MAX_KEYWORDS}
                  </span>
                </div>

                <div className="flex gap-2">
                  {/* 16px mobile input avoids iOS Safari auto-zoom */}
                  <input
                    id={inputId}
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleDraftKeyDown}
                    placeholder="예: 아이폰18, GPT-5, (시안|서안)&중국 -채서안"
                    className="min-h-11 min-w-0 flex-1 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-base text-stone-900 placeholder:text-stone-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={commitDraft}
                    disabled={draft.trim().length === 0 || selectedKeywords.length >= MAX_KEYWORDS}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    추가
                  </button>
                </div>

                <KeywordExpressionPreview value={draft} allowCommaList />
                <KeywordSyntaxHelp onInsertExample={(example) => setDraft(example)} />

                {notice && (
                  <p
                    role="status"
                    className="text-xs font-medium text-amber-700 dark:text-amber-300"
                  >
                    {notice}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-600 dark:text-zinc-400">
                  선택한 키워드
                </p>
                {selectedKeywords.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-3 text-xs text-stone-600 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400">
                    아직 선택한 키워드가 없습니다. 직접 입력하거나 아래 추천 키워드를 눌러 추가해
                    보세요.
                  </div>
                ) : (
                  <ul className="flex flex-wrap gap-2" aria-label="선택된 키워드 목록">
                    {selectedKeywords.map((keyword, index) => (
                      <li
                        key={normalizeKeyword(keyword)}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-indigo-50 py-1 pl-2.5 pr-1.5 text-xs font-semibold text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30"
                      >
                        <span className="tabular-nums text-indigo-600 dark:text-indigo-300">
                          {index + 1}.
                        </span>
                        <span>{keyword}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveKeyword(keyword)}
                          aria-label={`${keyword} 제거`}
                          className="rounded-full p-1 text-indigo-600 transition-colors hover:bg-indigo-200/70 hover:text-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-500/30 dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-600 dark:text-zinc-400">
                  빠른 선택 (주요 분야)
                </p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTED_KEYWORDS.map((keyword) => {
                    const active = selectedSet.has(normalizeKeyword(keyword));
                    return (
                      <button
                        key={keyword}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleToggleSuggestion(keyword)}
                        className={`min-h-9 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-400 dark:bg-indigo-600 dark:text-white'
                            : 'border-stone-200 bg-white text-stone-700 hover:border-indigo-300 hover:bg-indigo-50/60 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:border-indigo-400/60 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {keyword}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-stone-200 bg-white/85 px-5 py-3.5 sm:flex-row sm:justify-end sm:px-6 dark:border-zinc-800 dark:bg-[#0b0c0f]/80">
              <button
                type="button"
                onClick={() => void handleSkip()}
                disabled={isSubmitting}
                className="min-h-11 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                건너뛰기
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="min-h-11 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
              >
                {selectedKeywords.length > 0
                  ? `이 키워드로 시작하기 (${selectedKeywords.length}개)`
                  : '기본 피드로 시작하기'}
              </button>
            </div>
          </form>
        </div>
      )}
    </dialog>
  );
}
