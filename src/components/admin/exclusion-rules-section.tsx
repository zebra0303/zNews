'use client';

import { Ban, CheckCircle2, FlaskConical, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useId, useMemo, useState } from 'react';
import { formatIsoDate } from '@/domain/format-date';
import { extractKeywords } from '@/domain/keywords/extractor';
import { containsHangul, normalizeKeyword } from '@/domain/keywords/normalizer';
import { evaluateArticleExclusion } from '@/domain/scoring/article-filter';
import type { Article, ExclusionReason, ExclusionRule, KeywordScore } from '@/domain/types';
import type { QuickExclusionInput } from '@/store/use-news-store';

function describeExclusionReason(
  reason: ExclusionReason | undefined,
  matchedRuleId: string | undefined,
  rules: ExclusionRule[]
): string {
  if (reason === 'global_phrase') {
    const rule = rules.find((item) => item.id === matchedRuleId);
    return rule ? `전역 제외 문구 "${rule.excludePhrase}"` : '전역 제외 문구';
  }
  if (reason === 'keyword_phrase') {
    const rule = rules.find((item) => item.id === matchedRuleId);
    if (rule) {
      const label = rule.targetDisplayLabel || rule.targetKeyword || '';
      return `조건부 규칙 [${label}] + "${rule.excludePhrase}"`;
    }
    return '조건부 제외 문구';
  }
  if (reason === 'negative_interest') {
    return '부정 관심도 임계치 초과';
  }
  if (reason === 'dismissed') {
    return '숨김 처리된 기사';
  }
  return '필터 조건 일치';
}

export interface ExclusionRulesSectionProps {
  topKeywords: KeywordScore[];
  keywordScores: KeywordScore[];
  exclusionRules: ExclusionRule[];
  negativeAffinities: Record<string, number>;
  onAddExclusionRule: (input: QuickExclusionInput) => Promise<void>;
  onDeleteExclusionRule: (id: string) => Promise<void>;
}

export function ExclusionRulesSection({
  topKeywords,
  keywordScores,
  exclusionRules,
  negativeAffinities,
  onAddExclusionRule,
  onDeleteExclusionRule,
}: ExclusionRulesSectionProps) {
  const headingId = useId();
  const targetKeywordInputId = useId();
  const targetDatalistId = useId();
  const excludePhraseInputId = useId();
  const testTitleInputId = useId();
  const testSummaryInputId = useId();

  const [targetKeyword, setTargetKeyword] = useState('');
  const [excludePhrase, setExcludePhrase] = useState('');
  const [testTitle, setTestTitle] = useState('');
  const [testSummary, setTestSummary] = useState('');

  const canAddRule = excludePhrase.trim().length > 0;
  const hasTestInput = testTitle.trim().length > 0 || testSummary.trim().length > 0;

  const liveTestResult = useMemo(() => {
    if (!hasTestInput) return null;

    const previewArticle: Article = {
      id: '__admin_exclusion_preview__',
      title: testTitle,
      summary: testSummary,
      url: 'https://example.com/preview',
      source: 'google-news-ko',
      sourceLabel: '미리보기',
      category: 'tech',
      language: containsHangul(`${testTitle} ${testSummary}`) ? 'ko' : 'en',
      publishedAt: '',
      keywords: extractKeywords({ title: testTitle, summary: testSummary }),
    };

    const result = evaluateArticleExclusion(previewArticle, {
      exclusionRules,
      dismissedArticleIds: new Set<string>(),
      negativeAffinities: new Map(Object.entries(negativeAffinities)),
      activeScores: keywordScores,
    });

    return {
      ...result,
      reasonText: result.excluded
        ? describeExclusionReason(result.reason, result.matchedRuleId, exclusionRules)
        : null,
    };
  }, [hasTestInput, testTitle, testSummary, exclusionRules, negativeAffinities, keywordScores]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedPhrase = excludePhrase.trim();
    if (!trimmedPhrase) return;

    const trimmedTarget = targetKeyword.trim();
    const normTarget = trimmedTarget ? normalizeKeyword(trimmedTarget) : '';

    if (normTarget) {
      const matched = keywordScores.find((item) => normalizeKeyword(item.keyword) === normTarget);
      await onAddExclusionRule({
        targetKeyword: normTarget,
        targetDisplayLabel: matched?.displayLabel ?? trimmedTarget,
        excludePhrase: trimmedPhrase,
      });
    } else {
      await onAddExclusionRule({ excludePhrase: trimmedPhrase });
    }

    setTargetKeyword('');
    setExcludePhrase('');
  };

  return (
    <section
      id="admin-exclusions"
      aria-labelledby={headingId}
      className="scroll-mt-28 rounded-xl border border-stone-200/90 bg-white p-4 sm:p-5 dark:border-zinc-800/85 dark:bg-[#12141a]"
    >
      <div className="border-b border-stone-200/75 pb-4 dark:border-zinc-800">
        <h2
          id={headingId}
          className="text-base font-bold tracking-tight text-zinc-950 dark:text-white"
        >
          제외 필터 규칙
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
          특정 키워드와 함께 특정 문구가 포함된 기사(예: 키워드 &apos;애플&apos; + 제외 문구
          &apos;주가&apos;) 또는 모든 기사에서 특정 문구(예: &apos;광고&apos;, &apos;협찬&apos;)를
          자동으로 제외합니다.
        </p>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200/90 bg-stone-50/75 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end dark:border-zinc-800 dark:bg-zinc-950/60"
          >
            <div>
              <label
                htmlFor={targetKeywordInputId}
                className="mb-1 block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
              >
                대상 키워드 (비워두면 전체 기사 적용)
              </label>
              {/* 16px mobile inputs prevent iOS Safari focus auto-zoom */}
              <input
                id={targetKeywordInputId}
                type="text"
                list={targetDatalistId}
                value={targetKeyword}
                onChange={(e) => setTargetKeyword(e.target.value)}
                placeholder="예: 애플 (선택)"
                className="min-h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:outline-none sm:min-h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400"
              />
              <datalist id={targetDatalistId}>
                {topKeywords.map((item) => (
                  <option key={item.keyword} value={item.displayLabel} />
                ))}
              </datalist>
            </div>

            <div>
              <label
                htmlFor={excludePhraseInputId}
                className="mb-1 block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
              >
                제외할 문구
              </label>
              <input
                id={excludePhraseInputId}
                type="text"
                required
                value={excludePhrase}
                onChange={(e) => setExcludePhrase(e.target.value)}
                placeholder="예: 주가, 사전예약, 광고"
                className="min-h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:outline-none sm:min-h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400"
              />
            </div>

            <button
              type="submit"
              disabled={!canAddRule}
              className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 sm:h-[34px] sm:min-h-0 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              규칙 추가
            </button>
          </form>

          {exclusionRules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/50 px-4 py-7 text-center text-xs text-zinc-500 dark:border-zinc-700 dark:bg-zinc-950/40 dark:text-zinc-400">
              등록된 제외 필터 규칙이 없습니다.
            </div>
          ) : (
            <ul
              aria-label="등록된 제외 필터 규칙"
              className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/40"
            >
              {exclusionRules.map((rule) => {
                const isConditional = Boolean(rule.targetKeyword);
                const targetLabel = rule.targetDisplayLabel || rule.targetKeyword;
                return (
                  <li
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {isConditional ? (
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200">
                          조건부: {targetLabel}
                        </span>
                      ) : (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-200">
                          전역 제외
                        </span>
                      )}
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        &quot;{rule.excludePhrase}&quot;
                      </span>
                      <span className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                        {formatIsoDate(rule.createdAt)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void onDeleteExclusionRule(rule.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-400/30 dark:bg-zinc-900 dark:text-rose-300 dark:hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      삭제
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-stone-200/90 bg-stone-50/75 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
          <div className="mb-3 flex items-center gap-2">
            <FlaskConical
              className="h-4 w-4 text-indigo-600 dark:text-indigo-400"
              aria-hidden="true"
            />
            <h3 className="text-xs font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              제외 규칙 실시간 테스트
            </h3>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor={testTitleInputId}
                className="mb-1 block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
              >
                테스트 기사 제목
              </label>
              <input
                id={testTitleInputId}
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="예: 애플 주가 급락"
                className="min-h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:outline-none sm:min-h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400"
              />
            </div>

            <div>
              <label
                htmlFor={testSummaryInputId}
                className="mb-1 block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
              >
                테스트 기사 요약 (선택)
              </label>
              <input
                id={testSummaryInputId}
                type="text"
                value={testSummary}
                onChange={(e) => setTestSummary(e.target.value)}
                placeholder="예: 증권가 목표가 하향 조정"
                className="min-h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 placeholder:text-stone-500 focus:border-indigo-500 focus:outline-none sm:min-h-8 sm:text-xs dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400"
              />
            </div>

            <div
              role="status"
              aria-live="polite"
              className={`rounded-lg border px-3 py-2.5 text-xs ${
                !liveTestResult
                  ? 'border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400'
                  : liveTestResult.excluded
                    ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-200'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/15 dark:text-emerald-200'
              }`}
            >
              {!liveTestResult ? (
                <p>테스트할 제목이나 요약을 입력하면 현재 규칙 적용 결과가 즉시 표시됩니다.</p>
              ) : liveTestResult.excluded ? (
                <div className="flex items-start gap-2">
                  <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-bold">제외됨</p>
                    <p className="mt-0.5 text-[11px] opacity-90">
                      사유: {liveTestResult.reasonText}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="font-bold">통과 (피드 노출)</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
