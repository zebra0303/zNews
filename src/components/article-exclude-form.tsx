'use client';

import { type FormEvent, useId, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import type { QuickExclusionInput } from '@/store/use-news-store';

export interface ArticleExcludeFormProps {
  keywordOptions: string[];
  defaultTargetKeyword: string;
  onApply: (quickExclusion: QuickExclusionInput) => void;
  onCancel: () => void;
}

/**
 * Inline quick-exclusion form mounted lazily only when the user opens "문구 제외" on a card.
 */
export function ArticleExcludeForm({
  keywordOptions,
  defaultTargetKeyword,
  onApply,
  onCancel,
}: ArticleExcludeFormProps) {
  const targetSelectId = useId();
  const phraseInputId = useId();
  const [targetKeyword, setTargetKeyword] = useState(defaultTargetKeyword);
  const [excludePhrase, setExcludePhrase] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedPhrase = excludePhrase.trim();
    if (!trimmedPhrase) return;

    const trimmedTarget = targetKeyword.trim();
    onApply({
      targetKeyword: trimmedTarget || undefined,
      targetDisplayLabel: trimmedTarget || undefined,
      excludePhrase: trimmedPhrase,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 flex flex-col gap-2 rounded-xl border border-stone-200/90 bg-white p-3 shadow-xs sm:flex-row sm:items-end dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="sm:w-36">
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
          className="w-full rounded-lg border border-stone-300 bg-stone-50 px-2 py-1.5 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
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
          className="w-full rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-xs text-zinc-900 placeholder:text-stone-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="submit"
          disabled={excludePhrase.trim().length === 0}
          className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-300"
        >
          규칙 적용 &amp; 숨기기
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
        >
          취소
        </button>
      </div>
    </form>
  );
}
