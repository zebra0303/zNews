'use client';

import { Check, EyeOff, Minus, Pencil, Pin, PinOff, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useId, useMemo, useState } from 'react';
import { formatIsoDate } from '@/domain/format-date';
import { parseKeywordExpression } from '@/domain/keywords/query-expression';
import type { FeedLanguageFilter, KeywordScore } from '@/domain/types';
import { validateKeywordInputList } from '@/store/store-helpers';
import {
  KeywordExpressionPreview,
  KeywordLabelBadge,
  KeywordSyntaxHelp,
} from '../keyword-expression-preview';

const TOP_KEYWORDS_LIMIT = 30;

export interface TopKeywordsSectionProps {
  isHydrated: boolean;
  topKeywords: KeywordScore[];
  totalKeywordsCount: number;
  activeDynamicKeywords: Set<string>;
  selectedLanguage: FeedLanguageFilter;
  onAddManualKeyword: (keyword: string) => Promise<void>;
  onRenameKeyword: (oldKeyword: string, newDisplayLabel: string) => Promise<void>;
  onDeleteKeyword: (keyword: string) => Promise<void>;
  onAdjustKeywordBoost: (keyword: string, displayLabel: string, delta: number) => Promise<void>;
  onTogglePinKeyword: (keyword: string, displayLabel: string) => Promise<void>;
  onMuteKeyword: (keyword: string, displayLabel: string) => Promise<void>;
}

export function TopKeywordsSection({
  isHydrated,
  topKeywords,
  totalKeywordsCount,
  activeDynamicKeywords,
  selectedLanguage,
  onAddManualKeyword,
  onRenameKeyword,
  onDeleteKeyword,
  onAdjustKeywordBoost,
  onTogglePinKeyword,
  onMuteKeyword,
}: TopKeywordsSectionProps) {
  const headingId = useId();
  const newKeywordInputId = useId();

  const [newKeywordInput, setNewKeywordInput] = useState('');
  const [editingKeyword, setEditingKeyword] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDeleteKeyword, setConfirmDeleteKeyword] = useState<string | null>(null);

  const maxScore = useMemo(() => Math.max(topKeywords[0]?.score ?? 1, 1), [topKeywords]);
  const newInputValidation = useMemo(
    () => validateKeywordInputList(newKeywordInput),
    [newKeywordInput]
  );
  const canAddKeyword =
    newInputValidation.validItems.length > 0 && newInputValidation.firstError === null;

  const editParsed = useMemo(() => parseKeywordExpression(editValue), [editValue]);
  const canSaveEdit = editParsed.valid;

  const submitNewKeywords = async () => {
    if (!canAddKeyword) return;
    const parts = newInputValidation.validItems;

    setNewKeywordInput('');
    for (const part of parts) {
      await onAddManualKeyword(part);
    }
  };

  const handleNewKeywordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitNewKeywords();
  };

  const handleNewKeywordKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitNewKeywords();
    }
  };

  const startEditing = (keyword: string, displayLabel: string) => {
    setConfirmDeleteKeyword(null);
    setEditingKeyword(keyword);
    setEditValue(displayLabel);
  };

  const cancelEditing = () => {
    setEditingKeyword(null);
    setEditValue('');
  };

  const commitEditing = async (oldKeyword: string) => {
    const trimmed = editValue.trim();
    if (!parseKeywordExpression(trimmed).valid) return;
    await onRenameKeyword(oldKeyword, trimmed);
    cancelEditing();
  };

  const handleEditKeyDown = (event: KeyboardEvent<HTMLInputElement>, oldKeyword: string) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void commitEditing(oldKeyword);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditing();
    }
  };

  const handleConfirmDelete = async (keyword: string) => {
    await onDeleteKeyword(keyword);
    setConfirmDeleteKeyword(null);
  };

  return (
    <section
      id="admin-keywords"
      aria-labelledby={headingId}
      className="scroll-mt-28 rounded-xl border border-stone-200/90 bg-white p-4 sm:p-5 dark:border-zinc-800/85 dark:bg-[#12141a]"
    >
      <div className="flex flex-col gap-3 border-b border-stone-200/75 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
        <div>
          <h2
            id={headingId}
            className="text-base font-bold tracking-tight text-zinc-950 dark:text-white"
          >
            Top 30 키워드 랭킹
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
            시간 감쇠 점수 상위 30개 키워드의 이름을 수정하거나, 점수 조정·고정·뮤트·영구 삭제할 수
            있습니다.
            {selectedLanguage !== 'all' && (
              <span className="ml-1 font-medium text-indigo-600 dark:text-indigo-300">
                (언어 필터: {selectedLanguage === 'ko' ? '한국어' : 'English'} 기준 동적 검색 표시)
              </span>
            )}
          </p>
        </div>

        <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:min-w-96">
          <form onSubmit={handleNewKeywordSubmit} className="flex w-full items-center gap-2">
            <label htmlFor={newKeywordInputId} className="sr-only">
              새 키워드 추가
            </label>
            {/* 16px mobile text prevents iOS Safari auto-zoom on focus */}
            <input
              id={newKeywordInputId}
              type="text"
              value={newKeywordInput}
              onChange={(e) => setNewKeywordInput(e.target.value)}
              onKeyDown={handleNewKeywordKeyDown}
              placeholder="새 키워드 / 조건식 (예: (시안|서안)&중국 -채서안)"
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:min-h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
            />
            <button
              type="submit"
              disabled={!canAddKeyword}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-8 sm:px-3 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>추가</span>
            </button>
          </form>
          <KeywordExpressionPreview value={newKeywordInput} allowCommaList />
          <KeywordSyntaxHelp onInsertExample={(example) => setNewKeywordInput(example)} />
        </div>
      </div>

      {!isHydrated ? (
        <div className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
          저장된 키워드 데이터를 불러오는 중입니다...
        </div>
      ) : topKeywords.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-zinc-200 bg-zinc-50 px-4 py-10 text-center text-xs leading-relaxed text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/60 dark:text-zinc-400">
          아직 등록된 관심 키워드가 없습니다. 위 입력창에서 키워드를 추가하거나 기사를 클릭해
          보세요.
        </div>
      ) : (
        <>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={headingId}
            className="responsive-table-wrap mt-3"
          >
            <table
              aria-label="Top 30 키워드 랭킹"
              className="w-full border-collapse text-left text-xs"
            >
              <thead>
                <tr className="border-b border-stone-200 text-[11px] font-semibold uppercase tracking-wide text-stone-500 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="w-14 py-2 pr-3">
                    순위
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    키워드
                  </th>
                  <th scope="col" className="w-40 py-2 pr-4">
                    감쇠 점수
                  </th>
                  <th scope="col" className="w-36 py-2 pr-4">
                    기록 / 마지막 활동
                  </th>
                  <th scope="col" className="w-[330px] py-2 text-right">
                    작업
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-zinc-800/80">
                {topKeywords.map((item, idx) => {
                  const rank = idx + 1;
                  const isPinned = item.status === 'pinned';
                  const isDynamicActive = activeDynamicKeywords.has(item.keyword);
                  const isEditing = editingKeyword === item.keyword;
                  const isConfirmingDelete = confirmDeleteKeyword === item.keyword;
                  const barPercent = Math.max(
                    6,
                    Math.min(100, Math.round((item.score / maxScore) * 100))
                  );
                  const activityDate = formatIsoDate(item.lastInteractedAt);

                  return (
                    <tr
                      key={item.keyword}
                      className="group transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-950/50"
                    >
                      <td
                        data-col="rank"
                        data-label="순위"
                        className="py-2.5 pr-3 font-bold tabular-nums text-stone-600 dark:text-zinc-400"
                      >
                        #{rank}
                      </td>

                      <td data-col="keyword" data-label="키워드" className="py-2.5 pr-4">
                        {isEditing ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <input
                                type="text"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                onKeyDown={(e) => handleEditKeyDown(e, item.keyword)}
                                aria-label={`${item.displayLabel} 새 키워드 이름`}
                                autoFocus
                                className="min-h-9 min-w-36 flex-1 rounded-md border border-indigo-400 bg-white px-2.5 py-1 text-base font-medium text-zinc-900 focus:border-indigo-600 focus:outline-none sm:min-h-7 sm:text-xs dark:border-indigo-400/70 dark:bg-zinc-950 dark:text-zinc-100"
                              />
                              <button
                                type="button"
                                onClick={() => void commitEditing(item.keyword)}
                                disabled={!canSaveEdit}
                                className="inline-flex min-h-8 items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40 sm:min-h-7 sm:px-2 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                                저장
                              </button>
                              <button
                                type="button"
                                onClick={cancelEditing}
                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 sm:min-h-7 sm:px-2 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                                취소
                              </button>
                            </div>
                            <KeywordExpressionPreview value={editValue} />
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <KeywordLabelBadge
                              label={item.displayLabel}
                              className="font-semibold text-zinc-900 dark:text-zinc-100"
                            />
                            {isPinned && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                                고정
                              </span>
                            )}
                            {isDynamicActive && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">
                                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                동적 검색 활성
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      <td data-col="score" data-label="감쇠 점수" className="py-2.5 pr-4">
                        <div className="flex flex-1 items-center gap-2">
                          <span className="w-11 shrink-0 font-bold tabular-nums text-zinc-800 dark:text-zinc-200">
                            {item.score.toFixed(2)}
                          </span>
                          <div className="h-1.5 w-24 flex-1 overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                            <div
                              className={`h-full rounded-full transition-all ${
                                isDynamicActive
                                  ? 'bg-indigo-600 dark:bg-indigo-400'
                                  : 'bg-zinc-400 dark:bg-zinc-500'
                              }`}
                              style={{ width: `${barPercent}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td
                        data-col="activity"
                        data-label="활동"
                        className="py-2.5 pr-4 tabular-nums text-stone-600 dark:text-zinc-400"
                      >
                        <div className="flex items-center">
                          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                            {item.rawEventCount}회
                          </span>
                          <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
                          <time
                            dateTime={
                              Number.isFinite(item.lastInteractedAt)
                                ? new Date(item.lastInteractedAt).toISOString()
                                : undefined
                            }
                          >
                            {activityDate}
                          </time>
                        </div>
                      </td>

                      <td data-col="actions" className="py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5 sm:gap-1">
                          {!isEditing && (
                            <button
                              type="button"
                              onClick={() => startEditing(item.keyword, item.displayLabel)}
                              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 sm:min-h-7 sm:px-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              수정
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              void onAdjustKeywordBoost(item.keyword, item.displayLabel, 1)
                            }
                            aria-label={`${item.displayLabel} 점수 +1`}
                            title="점수 +1"
                            className="inline-flex min-h-8 items-center rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-semibold tabular-nums text-emerald-700 transition-colors hover:bg-emerald-50 sm:min-h-7 sm:px-1.5 dark:border-zinc-700 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
                          >
                            <Plus className="h-3 w-3" aria-hidden="true" />1
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void onAdjustKeywordBoost(item.keyword, item.displayLabel, -1)
                            }
                            aria-label={`${item.displayLabel} 점수 -1`}
                            title="점수 -1"
                            className="inline-flex min-h-8 items-center rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-semibold tabular-nums text-zinc-600 transition-colors hover:bg-zinc-100 sm:min-h-7 sm:px-1.5 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <Minus className="h-3 w-3" aria-hidden="true" />1
                          </button>

                          <button
                            type="button"
                            onClick={() => void onTogglePinKeyword(item.keyword, item.displayLabel)}
                            aria-pressed={isPinned}
                            aria-label={
                              isPinned
                                ? `${item.displayLabel} 고정 해제`
                                : `${item.displayLabel} 고정`
                            }
                            title={isPinned ? '고정 해제' : '상단 고정'}
                            className={`inline-flex min-h-8 min-w-8 items-center justify-center rounded-md border p-1 transition-colors sm:min-h-7 sm:min-w-7 ${
                              isPinned
                                ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-200'
                                : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                            }`}
                          >
                            {isPinned ? (
                              <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => void onMuteKeyword(item.keyword, item.displayLabel)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:min-h-7 sm:px-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
                          >
                            <EyeOff className="h-3 w-3" aria-hidden="true" />
                            뮤트
                          </button>

                          {!isConfirmingDelete ? (
                            <button
                              type="button"
                              onClick={() => {
                                cancelEditing();
                                setConfirmDeleteKeyword(item.keyword);
                              }}
                              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-50 sm:min-h-7 sm:px-2 dark:border-rose-400/30 dark:bg-zinc-900 dark:text-rose-300 dark:hover:bg-rose-500/15"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              삭제
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 p-0.5 dark:border-rose-400/40 dark:bg-rose-500/15">
                              <button
                                type="button"
                                onClick={() => void handleConfirmDelete(item.keyword)}
                                className="min-h-7 rounded bg-rose-700 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 sm:min-h-6 sm:px-2 dark:bg-rose-500 dark:hover:bg-rose-400"
                              >
                                확인
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKeyword(null)}
                                className="min-h-7 rounded bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 sm:min-h-6 sm:px-2 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                              >
                                취소
                              </button>
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalKeywordsCount > TOP_KEYWORDS_LIMIT && (
            <p className="mt-3 text-right text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              상위 {TOP_KEYWORDS_LIMIT}개 표시 중 (전체 활성 키워드 {totalKeywordsCount}개)
            </p>
          )}
        </>
      )}
    </section>
  );
}
