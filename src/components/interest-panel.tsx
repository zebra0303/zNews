'use client';

import { cn } from '@zebra/core';
import { ConfirmModal } from '@zebra/core/client';
import {
  ArrowRight,
  ChevronDown,
  EyeOff,
  Loader2,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, type KeyboardEvent, memo, useId, useMemo, useState } from 'react';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import {
  MAX_HALF_LIFE_DAYS,
  MIN_HALF_LIFE_DAYS,
  selectDynamicQuerySpecs,
} from '@/domain/scoring/time-decay';
import type { FeedLanguageFilter, KeywordRule, KeywordScore, UserSettings } from '@/domain/types';
import { validateKeywordInputList } from '@/store/store-helpers';
import {
  KeywordExpressionPreview,
  KeywordLabelBadge,
  KeywordSyntaxHelp,
} from './keyword-expression-preview';

export interface InterestPanelProps {
  keywordScores: KeywordScore[];
  mutedRules: KeywordRule[];
  settings: UserSettings;
  selectedLanguage: FeedLanguageFilter;
  activeKeywordFilter: string | null;
  eventsCount: number;
  exclusionRulesCount: number;
  dismissedCount: number;
  onAddManualKeyword: (keyword: string) => void | Promise<void>;
  onSelectKeywordFilter: (keyword: string | null) => void;
  onTogglePinKeyword: (keyword: string, displayLabel: string) => void | Promise<void>;
  onMuteKeyword: (keyword: string, displayLabel: string) => void | Promise<void>;
  onUnmuteKeyword: (keyword: string) => void | Promise<void>;
  onChangeHalfLifeDays: (days: number) => void | Promise<void>;
  onReopenOnboarding: () => void;
  onResetHistory: () => void | Promise<void>;
}

const SIDEBAR_LEADERBOARD_LIMIT = 15;

export const InterestPanel = memo(function InterestPanel({
  keywordScores,
  mutedRules,
  settings,
  selectedLanguage,
  activeKeywordFilter,
  eventsCount,
  exclusionRulesCount,
  dismissedCount,
  onAddManualKeyword,
  onSelectKeywordFilter,
  onTogglePinKeyword,
  onMuteKeyword,
  onUnmuteKeyword,
  onChangeHalfLifeDays,
  onReopenOnboarding,
  onResetHistory,
}: InterestPanelProps) {
  const manualInputId = useId();
  const sliderId = useId();
  const [manualInput, setManualInput] = useState('');
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [draftHalfLife, setDraftHalfLife] = useState(settings.halfLifeDays);
  const [prevSavedHalfLife, setPrevSavedHalfLife] = useState(settings.halfLifeDays);
  const [isApplyingHalfLife, setIsApplyingHalfLife] = useState(false);

  if (settings.halfLifeDays !== prevSavedHalfLife) {
    setPrevSavedHalfLife(settings.halfLifeDays);
    setDraftHalfLife(settings.halfLifeDays);
  }

  const isHalfLifeDirty = draftHalfLife !== settings.halfLifeDays;

  const handleApplyHalfLife = async () => {
    if (!isHalfLifeDirty || isApplyingHalfLife) return;
    setIsApplyingHalfLife(true);
    try {
      await onChangeHalfLifeDays(draftHalfLife);
    } finally {
      setIsApplyingHalfLife(false);
    }
  };

  const visibleKeywords = useMemo(
    () => keywordScores.slice(0, SIDEBAR_LEADERBOARD_LIMIT),
    [keywordScores]
  );

  const maxScore = useMemo(() => {
    const first = visibleKeywords[0]?.score ?? 1;
    return Math.max(first, 1);
  }, [visibleKeywords]);

  const activeDynamicKeywords = useMemo(() => {
    const specs = selectDynamicQuerySpecs(
      keywordScores,
      settings.maxDynamicKeywords,
      selectedLanguage
    );
    return new Set(specs.map((spec) => spec.keyword));
  }, [keywordScores, settings.maxDynamicKeywords, selectedLanguage]);

  const normalizedFilter = activeKeywordFilter ? normalizeKeyword(activeKeywordFilter) : null;
  const inputValidation = useMemo(() => validateKeywordInputList(manualInput), [manualInput]);
  const canSubmitManual =
    inputValidation.validItems.length > 0 && inputValidation.firstError === null;

  const submitManualKeywords = async () => {
    if (!canSubmitManual) return;
    const parts = inputValidation.validItems;

    setManualInput('');
    for (const part of parts) {
      await onAddManualKeyword(part);
    }
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitManualKeywords();
  };

  const handleManualKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitManualKeywords();
    }
  };

  const handleConfirmReset = async () => {
    await onResetHistory();
    setConfirmingReset(false);
  };

  return (
    <div className="space-y-5">
      {/* Section 1: Clean Editorial Interest Leaderboard */}
      <section>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-xs font-extrabold tracking-wider text-stone-600 uppercase dark:text-zinc-300">
              관심 키워드 리더보드
            </h2>
            <span className="text-xs font-semibold tabular-nums text-stone-500 dark:text-zinc-400">
              {keywordScores.length}개
            </span>
          </div>
          <Link
            href="/admin"
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-600 transition-colors hover:text-indigo-700 hover:underline dark:text-indigo-400 dark:hover:text-indigo-300"
          >
            <span>Top 30</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>

        <form onSubmit={handleManualSubmit} className="mb-1.5 flex gap-1.5">
          <label htmlFor={manualInputId} className="sr-only">
            관심 키워드 추가
          </label>
          {/* Use 16px text below sm to avoid iOS Safari auto-zoom while preserving compact sidebar sizing */}
          <input
            id={manualInputId}
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            onKeyDown={handleManualKeyDown}
            placeholder="키워드 또는 조건식 추가"
            className="min-h-10 min-w-0 flex-1 rounded-xl border border-stone-200/95 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:outline-none sm:min-h-8 sm:rounded-lg sm:py-1.5 sm:text-xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400"
          />
          <button
            type="submit"
            disabled={!canSubmitManual}
            aria-label="키워드 추가"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-8 sm:min-w-8 sm:rounded-lg sm:px-2.5 sm:py-1.5 dark:bg-indigo-500 dark:hover:bg-indigo-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <KeywordExpressionPreview value={manualInput} allowCommaList className="mb-2" />
        <KeywordSyntaxHelp
          onInsertExample={(example) => setManualInput(example)}
          className="mb-4"
        />

        {visibleKeywords.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 bg-white/70 px-3 py-6 text-center text-xs leading-relaxed text-stone-500 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
            아직 학습된 키워드가 없습니다.
            <br />
            다양한 카테고리의 기사를 읽어보세요 — 조회할수록 키워드 점수가 올라 나만의 맞춤 피드가
            됩니다.
          </div>
        ) : (
          <ul className="space-y-2.5">
            {visibleKeywords.map((item, idx) => {
              const barPercent = Math.max(
                6,
                Math.min(100, Math.round((item.score / maxScore) * 100))
              );
              const isDynamicActive = activeDynamicKeywords.has(item.keyword);
              const isFiltered = normalizedFilter === normalizeKeyword(item.keyword);
              const isPinned = item.status === 'pinned';

              return (
                <li
                  key={item.keyword}
                  className={cn(
                    'group rounded-lg px-2 py-1.5 transition-colors',
                    isFiltered
                      ? 'bg-indigo-50/90 ring-1 ring-inset ring-indigo-200 dark:bg-indigo-500/15 dark:ring-indigo-400/35'
                      : 'hover:bg-stone-100/80 dark:hover:bg-zinc-900/80'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectKeywordFilter(isFiltered ? null : item.displayLabel)}
                      className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 text-left sm:min-h-7"
                    >
                      <span className="w-4 shrink-0 text-[11px] font-semibold tabular-nums text-stone-500 dark:text-zinc-400">
                        {idx + 1}
                      </span>
                      <KeywordLabelBadge
                        label={item.displayLabel}
                        className={`truncate text-xs font-semibold transition-colors ${
                          isFiltered
                            ? 'text-indigo-700 dark:text-indigo-200'
                            : 'text-zinc-900 group-hover:text-indigo-700 dark:text-zinc-100 dark:group-hover:text-indigo-300'
                        }`}
                      />
                      {isPinned && (
                        <span className="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                          고정
                        </span>
                      )}
                      {isDynamicActive && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>검색 활성</span>
                        </span>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <span className="min-w-8 text-right text-[11px] font-bold tabular-nums text-stone-600 dark:text-zinc-300">
                        {item.score.toFixed(1)}
                      </span>
                      {/* Enlarged touch targets (36px mobile / 28px desktop) to meet WCAG touch sizing */}
                      <button
                        type="button"
                        onClick={() => void onTogglePinKeyword(item.keyword, item.displayLabel)}
                        aria-label={
                          isPinned ? `${item.displayLabel} 고정 해제` : `${item.displayLabel} 고정`
                        }
                        title={isPinned ? '고정 해제' : '상단 고정'}
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition-colors sm:h-7 sm:w-7 ${
                          isPinned
                            ? 'text-amber-600 hover:bg-amber-500/15 dark:text-amber-300'
                            : 'text-stone-500 hover:bg-stone-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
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
                        aria-label={`${item.displayLabel} 숨김`}
                        title="키워드 숨김"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-stone-500 transition-colors hover:bg-stone-200/70 hover:text-zinc-900 sm:h-7 sm:w-7 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-1.5 ml-5 h-1 overflow-hidden rounded-full bg-stone-200/80 dark:bg-zinc-800/90">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isDynamicActive
                          ? 'bg-indigo-600 dark:bg-indigo-400'
                          : 'bg-stone-400 dark:bg-zinc-600'
                      }`}
                      style={{ width: `${barPercent}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Section 2: Collapsible Algorithm & Filter Settings Accordion */}
      <section className="border-t border-stone-200/90 pt-4 dark:border-zinc-800/80">
        <button
          type="button"
          aria-expanded={settingsExpanded}
          onClick={() => setSettingsExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left transition-colors hover:text-zinc-950 dark:hover:text-white"
        >
          <div className="min-w-0">
            <span className="block text-xs font-bold tracking-tight text-zinc-800 dark:text-zinc-200">
              알고리즘 · 제외 규칙 설정
            </span>
            <span className="mt-0.5 block text-[11px] tabular-nums text-stone-500 dark:text-zinc-500">
              반감기 {settings.halfLifeDays}일 · 제외 규칙 {exclusionRulesCount}개 · 숨김{' '}
              {dismissedCount}건
            </span>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-stone-400 transition-transform dark:text-zinc-500 ${
              settingsExpanded ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        {settingsExpanded && (
          <div className="mt-4 space-y-4">
            {/* Half-life decay slider */}
            <div className="rounded-xl border border-stone-200/80 bg-white/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor={sliderId}
                  className="text-xs font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
                >
                  시간 감쇠 반감기 (H)
                </label>
                <span className="text-xs font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                  {isHalfLifeDirty
                    ? `${settings.halfLifeDays}일 → ${draftHalfLife}일`
                    : `${draftHalfLife}일`}
                </span>
              </div>

              <input
                id={sliderId}
                type="range"
                min={MIN_HALF_LIFE_DAYS}
                max={MAX_HALF_LIFE_DAYS}
                step={1}
                value={draftHalfLife}
                onChange={(e) => setDraftHalfLife(Number(e.target.value))}
                className="w-full cursor-pointer"
              />

              <div className="mt-1 flex justify-between text-[10px] tabular-nums text-stone-500 dark:text-zinc-400">
                <span>{MIN_HALF_LIFE_DAYS}일 (빠른 반영)</span>
                <span>{MAX_HALF_LIFE_DAYS}일 (장기 취향)</span>
              </div>

              <div className="mt-2.5 flex items-center justify-end gap-1.5">
                {isHalfLifeDirty && (
                  <button
                    type="button"
                    disabled={isApplyingHalfLife}
                    onClick={() => setDraftHalfLife(settings.halfLifeDays)}
                    className="min-h-8 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    취소
                  </button>
                )}
                <button
                  type="button"
                  disabled={!isHalfLifeDirty || isApplyingHalfLife}
                  onClick={() => void handleApplyHalfLife()}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                >
                  {isApplyingHalfLife && (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  )}
                  <span>{isHalfLifeDirty ? '반감기 적용' : '적용됨'}</span>
                </button>
              </div>

              <div className="mt-2.5 rounded-lg bg-stone-50 px-2.5 py-2 text-[11px] text-stone-600 dark:bg-zinc-950/70 dark:text-zinc-400">
                <p className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                  Score = Σ w · 0.5^(Δt / H)
                </p>
                <p className="mt-0.5 tabular-nums">
                  누적 상호작용 <strong className="font-semibold">{eventsCount}건</strong>
                </p>
              </div>
            </div>

            {/* Rules & shortcuts */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-600 dark:text-zinc-400">
                  제외 규칙 · 숨긴 기사
                </span>
                <Link
                  href="/admin"
                  className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  규칙 관리
                </Link>
              </div>

              <button
                type="button"
                onClick={onReopenOnboarding}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-200/95 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-stone-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <Sparkles
                  className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400"
                  aria-hidden="true"
                />
                관심 키워드 빠른 설정
              </button>

              {mutedRules.length > 0 && (
                <div className="border-t border-stone-200/75 pt-3 dark:border-zinc-800">
                  <p className="mb-2 text-[11px] font-semibold text-stone-500 dark:text-zinc-400">
                    숨긴 키워드 ({mutedRules.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {mutedRules.map((rule) => (
                      <button
                        key={rule.keyword}
                        type="button"
                        onClick={() => void onUnmuteKeyword(rule.keyword)}
                        className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-600 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
                      >
                        <span>{rule.displayLabel}</span>
                        <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                          복원
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-stone-200/75 pt-2.5 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setConfirmingReset(true)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-stone-500 transition-colors hover:bg-rose-50 hover:text-rose-700 dark:text-zinc-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  관심 기록 초기화
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <ConfirmModal
        isOpen={confirmingReset}
        title="관심 기록 초기화"
        message="북마크는 유지됩니다. 클릭·좋아요·감점 기록을 초기화할까요?"
        confirmLabel="초기화 확인"
        cancelLabel="취소"
        variant="danger"
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setConfirmingReset(false)}
      />
    </div>
  );
});
