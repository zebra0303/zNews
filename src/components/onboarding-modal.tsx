'use client';

import { Plus, Sparkles, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';

const MAX_KEYWORDS = 10;

const SUGGESTED_KEYWORDS = [
  '아이폰18',
  'GPT-5',
  'AI 반도체',
  '양자컴퓨터',
  'Rust',
  'arXiv AI',
  '우주망원경',
  '리만 가설',
  '로보틱스',
  '핵융합',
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
): { next: string[]; hitLimit: boolean; skippedShort: boolean } {
  const seen = new Set(current.map((item) => normalizeKeyword(item)));
  const next = [...current];
  let hitLimit = false;
  let skippedShort = false;

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    const norm = normalizeKeyword(trimmed);
    if (norm.length < 2) {
      skippedShort = true;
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

  return { next, hitLimit, skippedShort };
}

export function OnboardingModal({ isOpen, onComplete, onDismiss }: OnboardingModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const isOpenRef = useRef(isOpen);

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

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const clickedOutside =
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom;
      if (clickedOutside && isOpenRef.current) {
        void onDismiss();
      }
    };

    dialog.addEventListener('click', handleBackdropClick);
    return () => dialog.removeEventListener('click', handleBackdropClick);
  }, [onDismiss]);

  const commitDraft = () => {
    const candidates = splitKeywordInput(draft);
    if (candidates.length === 0) return;

    const { next, hitLimit, skippedShort } = appendUniqueKeywords(selectedKeywords, candidates);
    setSelectedKeywords(next);
    setDraft('');

    if (hitLimit) {
      setNotice(`최대 ${MAX_KEYWORDS}개까지만 선택할 수 있습니다.`);
    } else if (skippedShort) {
      setNotice('2글자 이상의 키워드를 입력해 주세요.');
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
      onCancel={(event) => {
        event.preventDefault();
        if (isOpenRef.current) {
          void onDismiss();
        }
      }}
      onClose={() => {
        if (isOpenRef.current) {
          void onDismiss();
        }
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[min(92vw,36rem)] max-h-[90dvh] overflow-y-auto rounded-2xl border border-stone-200 bg-white p-0 text-stone-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
    >
      <div className="flex flex-col">
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 px-6 py-5 dark:border-zinc-800">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              맞춤 피드 초기 설정
            </div>
            <h2 id={titleId} className="text-xl font-bold tracking-tight">
              관심 키워드로 맞춤 뉴스 시작하기
            </h2>
            <p
              id={descriptionId}
              className="text-sm leading-relaxed text-stone-600 dark:text-zinc-400"
            >
              최대 10개까지 입력할 수 있습니다 (모두 채우지 않거나 건너뛰어도 됩니다). 입력한 키워드
              위주의 최신 기사를 바로 불러옵니다.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSkip()}
            aria-label="닫기"
            className="rounded-lg p-1.5 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5 px-6 py-5">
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
              <input
                id={inputId}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleDraftKeyDown}
                placeholder="예: 아이폰18, GPT-5, 양자컴퓨터"
                className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
              <button
                type="button"
                onClick={commitDraft}
                disabled={draft.trim().length === 0 || selectedKeywords.length >= MAX_KEYWORDS}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                추가
              </button>
            </div>

            {notice && (
              <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-300">
                {notice}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-stone-600 dark:text-zinc-400">선택한 키워드</p>
            {selectedKeywords.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50/70 px-4 py-3 text-xs text-stone-500 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-400">
                아직 선택한 키워드가 없습니다. 직접 입력하거나 아래 추천 키워드를 눌러 추가해
                보세요.
              </div>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="선택된 키워드 목록">
                {selectedKeywords.map((keyword, index) => (
                  <li
                    key={normalizeKeyword(keyword)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 py-1 pl-2.5 pr-1.5 text-xs font-semibold text-indigo-800 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-400/30"
                  >
                    <span className="tabular-nums text-indigo-500 dark:text-indigo-300">
                      {index + 1}.
                    </span>
                    <span>{keyword}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveKeyword(keyword)}
                      aria-label={`${keyword} 제거`}
                      className="rounded-full p-0.5 text-indigo-500 transition-colors hover:bg-indigo-200/70 hover:text-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-500/30 dark:hover:text-white"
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
              빠른 선택 (테크·과학·수학)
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
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-400 dark:bg-indigo-500 dark:text-zinc-950'
                        : 'border-stone-200 bg-white text-stone-700 hover:border-indigo-300 hover:bg-indigo-50/60 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:border-indigo-400/60 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {keyword}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-stone-200 pt-4 sm:flex-row sm:justify-end dark:border-zinc-800">
            <button
              type="button"
              onClick={() => void handleSkip()}
              disabled={isSubmitting}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-700 transition-colors hover:bg-stone-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              건너뛰기
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:opacity-50 dark:bg-indigo-500 dark:text-white dark:hover:bg-indigo-400"
            >
              {selectedKeywords.length > 0
                ? `이 키워드로 시작하기 (${selectedKeywords.length}개)`
                : '기본 피드로 시작하기'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
