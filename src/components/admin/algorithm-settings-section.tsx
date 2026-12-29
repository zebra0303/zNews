'use client';

import { ConfirmModal } from '@zebra/core/client';
import { BookOpen, Loader2, RotateCcw, ShieldBan } from 'lucide-react';
import { useId, useState } from 'react';
import { MAX_HALF_LIFE_DAYS, MIN_HALF_LIFE_DAYS } from '@/domain/scoring/time-decay';
import type { KeywordRule, UserSettings } from '@/domain/types';

export interface AlgorithmSettingsSectionProps {
  settings: UserSettings;
  eventsCount: number;
  mutedRules: KeywordRule[];
  dismissedCount: number;
  offlineSavedCount?: number;
  onChangeHalfLifeDays: (days: number) => Promise<void>;
  onUnmuteKeyword: (keyword: string) => Promise<void>;
  onClearDismissedArticles: () => Promise<void>;
  onClearOfflineArticles?: () => Promise<void>;
  onResetHistory: () => Promise<void>;
}

export function AlgorithmSettingsSection({
  settings,
  eventsCount,
  mutedRules,
  dismissedCount,
  offlineSavedCount = 0,
  onChangeHalfLifeDays,
  onUnmuteKeyword,
  onClearDismissedArticles,
  onClearOfflineArticles,
  onResetHistory,
}: AlgorithmSettingsSectionProps) {
  const headingId = useId();
  const halfLifeSliderId = useId();
  const [confirmAction, setConfirmAction] = useState<'resetHistory' | 'clearOffline' | null>(null);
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

  const handleConfirmAction = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === 'resetHistory') {
      await onResetHistory();
    } else if (action === 'clearOffline' && onClearOfflineArticles) {
      await onClearOfflineArticles();
    }
  };

  return (
    <section id="admin-algorithm" aria-labelledby={headingId} className="scroll-mt-28">
      <h2
        id={headingId}
        className="mb-3 text-base font-bold tracking-tight text-zinc-950 dark:text-white"
      >
        알고리즘 &amp; 차단/숨김 관리
      </h2>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-stone-200/90 bg-white p-5 dark:border-zinc-800/85 dark:bg-[#12141a]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label
              htmlFor={halfLifeSliderId}
              className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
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
            id={halfLifeSliderId}
            type="range"
            min={MIN_HALF_LIFE_DAYS}
            max={MAX_HALF_LIFE_DAYS}
            step={1}
            value={draftHalfLife}
            onChange={(e) => setDraftHalfLife(Number(e.target.value))}
            className="w-full cursor-pointer"
          />

          <div className="mt-1 flex justify-between text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
            <span>{MIN_HALF_LIFE_DAYS}일 (빠른 반영)</span>
            <span>{MAX_HALF_LIFE_DAYS}일 (장기 취향)</span>
          </div>

          <div className="mt-3 flex items-center justify-end gap-2">
            {isHalfLifeDirty && (
              <button
                type="button"
                disabled={isApplyingHalfLife}
                onClick={() => setDraftHalfLife(settings.halfLifeDays)}
                className="min-h-8 rounded-lg border border-stone-200 bg-white px-3 py-1 text-xs font-semibold text-stone-600 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                취소
              </button>
            )}
            <button
              type="button"
              disabled={!isHalfLifeDirty || isApplyingHalfLife}
              onClick={() => void handleApplyHalfLife()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              {isApplyingHalfLife && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              <span>{isHalfLifeDirty ? '반감기 적용' : '적용됨'}</span>
            </button>
          </div>

          <div className="mt-3 rounded-xl bg-stone-50 px-3 py-2.5 text-[11px] text-stone-600 dark:bg-zinc-950/70 dark:text-zinc-400">
            <p className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
              Score = Σ w · 0.5^(Δt / H)
            </p>
            <p className="mt-1 tabular-nums">
              누적 상호작용 <strong className="font-semibold">{eventsCount}건</strong> · 최대 동적
              검색 <strong className="font-semibold">{settings.maxDynamicKeywords}개</strong>
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-stone-200/90 bg-white p-5 dark:border-zinc-800/85 dark:bg-[#12141a]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              <ShieldBan className="h-4 w-4 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              차단된 키워드 (뮤트)
            </h3>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {mutedRules.length}개
            </span>
          </div>

          {mutedRules.length === 0 ? (
            <p className="rounded-xl border border-dashed border-stone-200 bg-stone-50/60 px-3 py-5 text-center text-xs text-stone-500 dark:border-zinc-700 dark:bg-zinc-950/40 dark:text-zinc-400">
              차단(뮤트)된 키워드가 없습니다.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {mutedRules.map((rule) => (
                <button
                  key={rule.keyword}
                  type="button"
                  onClick={() => void onUnmuteKeyword(rule.keyword)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
                >
                  <span>{rule.displayLabel}</span>
                  <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                    복원
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col justify-between gap-4 rounded-xl border border-stone-200/90 bg-white p-5 dark:border-zinc-800/85 dark:bg-[#12141a]">
          <div>
            <h3 className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              숨긴 기사 및 기록 관리
            </h3>
            <p className="mt-1.5 text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
              숨긴 기사{' '}
              <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
                {dismissedCount}건
              </strong>
            </p>
            <button
              type="button"
              disabled={dismissedCount === 0}
              onClick={() => void onClearDismissedArticles()}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              숨긴 기사 모두 복원
            </button>

            {onClearOfflineArticles && (
              <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                <p className="flex items-center justify-between text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <BookOpen
                      className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400"
                      aria-hidden="true"
                    />
                    기기 오프라인 저장함
                  </span>
                  <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {offlineSavedCount}건
                  </strong>
                </p>
                <button
                  type="button"
                  disabled={offlineSavedCount === 0}
                  onClick={() => setConfirmAction('clearOffline')}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  오프라인 저장함 비우기
                </button>
              </div>
            )}
          </div>

          <div className="border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setConfirmAction('resetHistory')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-zinc-500 transition-colors hover:bg-rose-50 hover:text-rose-700 dark:text-zinc-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              관심 기록 초기화
            </button>
          </div>
        </div>
      </div>

      {/* Use @zebra/core/client ConfirmModal for accessible focus-trapped destructive confirmation */}
      <ConfirmModal
        isOpen={confirmAction !== null}
        title={confirmAction === 'clearOffline' ? '오프라인 저장함 비우기' : '관심 기록 초기화'}
        message={
          confirmAction === 'clearOffline'
            ? `기기에 저장된 오프라인 기사 ${offlineSavedCount}건을 모두 삭제할까요?`
            : '북마크는 유지됩니다. 클릭·좋아요·감점 기록을 초기화할까요?'
        }
        confirmLabel={confirmAction === 'clearOffline' ? '비우기' : '초기화 확인'}
        cancelLabel="취소"
        variant="danger"
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => setConfirmAction(null)}
      />
    </section>
  );
}
