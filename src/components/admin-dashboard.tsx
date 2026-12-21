'use client';

import {
  Ban,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FilterX,
  FlaskConical,
  Hash,
  Loader2,
  Lock,
  LogOut,
  Minus,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  ShieldBan,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useState } from 'react';
import { extractKeywords } from '@/domain/keywords/extractor';
import { containsHangul, normalizeKeyword } from '@/domain/keywords/normalizer';
import { evaluateArticleExclusion } from '@/domain/scoring/article-filter';
import {
  MAX_HALF_LIFE_DAYS,
  MIN_HALF_LIFE_DAYS,
  selectDynamicQuerySpecs,
} from '@/domain/scoring/time-decay';
import {
  COLOR_THEME_OPTIONS,
  DEFAULT_COLOR_THEME,
  DEFAULT_THEME_MODE,
  THEME_MODE_OPTIONS,
} from '@/domain/theme';
import type { Article, ExclusionReason, ExclusionRule } from '@/domain/types';
import { useNewsStore } from '@/store/use-news-store';

const TOP_KEYWORDS_LIMIT = 30;

function formatIsoDate(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '-';
  return new Date(timestamp).toISOString().slice(0, 10);
}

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

function AdminStatCard({
  label,
  value,
  unit,
  icon,
}: {
  label: string;
  value: string | number;
  unit?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-zinc-200/90 bg-white p-3 sm:p-3.5 dark:border-zinc-800/90 dark:bg-zinc-900/90">
      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
        <span>{label}</span>
        {icon}
      </div>
      <p className="mt-1 text-xl font-extrabold tracking-tight tabular-nums text-zinc-950 sm:text-2xl dark:text-white">
        {value}
        {unit && (
          <span className="ml-1 text-xs font-semibold text-zinc-500 dark:text-zinc-400">
            {unit}
          </span>
        )}
      </p>
    </div>
  );
}

export interface AdminDashboardProps {
  initialAuthEnabled?: boolean;
  initialAuthenticated?: boolean;
}

export function AdminDashboard({
  initialAuthEnabled,
  initialAuthenticated,
}: AdminDashboardProps = {}) {
  const router = useRouter();

  const isHydrated = useNewsStore((s) => s.isHydrated);
  const authEnabled = useNewsStore((s) => s.authEnabled);
  const isAuthenticated = useNewsStore((s) => s.isAuthenticated);
  const authResolved = useNewsStore((s) => s.authResolved);
  const events = useNewsStore((s) => s.events);
  const rules = useNewsStore((s) => s.rules);
  const exclusionRules = useNewsStore((s) => s.exclusionRules);
  const dismissedArticleIds = useNewsStore((s) => s.dismissedArticleIds);
  const settings = useNewsStore((s) => s.settings);
  const keywordScores = useNewsStore((s) => s.keywordScores);
  const negativeAffinities = useNewsStore((s) => s.negativeAffinities);
  const selectedLanguage = useNewsStore((s) => s.selectedLanguage);

  const hydrate = useNewsStore((s) => s.hydrate);
  const syncFromServer = useNewsStore((s) => s.syncFromServer);
  const setAuthStatus = useNewsStore((s) => s.setAuthStatus);
  const login = useNewsStore((s) => s.login);
  const logout = useNewsStore((s) => s.logout);
  const getTopKeywords = useNewsStore((s) => s.getTopKeywords);
  const addManualKeyword = useNewsStore((s) => s.addManualKeyword);
  const renameKeyword = useNewsStore((s) => s.renameKeyword);
  const deleteKeyword = useNewsStore((s) => s.deleteKeyword);
  const adjustKeywordBoost = useNewsStore((s) => s.adjustKeywordBoost);
  const togglePinKeyword = useNewsStore((s) => s.togglePinKeyword);
  const muteKeyword = useNewsStore((s) => s.muteKeyword);
  const unmuteKeyword = useNewsStore((s) => s.unmuteKeyword);
  const addExclusionRule = useNewsStore((s) => s.addExclusionRule);
  const deleteExclusionRule = useNewsStore((s) => s.deleteExclusionRule);
  const clearDismissedArticles = useNewsStore((s) => s.clearDismissedArticles);
  const setHalfLifeDays = useNewsStore((s) => s.setHalfLifeDays);
  const setColorTheme = useNewsStore((s) => s.setColorTheme);
  const setThemeMode = useNewsStore((s) => s.setThemeMode);
  const reopenOnboarding = useNewsStore((s) => s.reopenOnboarding);
  const resetHistory = useNewsStore((s) => s.resetHistory);

  const topKeywordsHeadingId = useId();
  const exclusionHeadingId = useId();
  const themeHeadingId = useId();
  const algorithmHeadingId = useId();
  const newKeywordInputId = useId();
  const targetKeywordInputId = useId();
  const targetDatalistId = useId();
  const excludePhraseInputId = useId();
  const testTitleInputId = useId();
  const testSummaryInputId = useId();
  const halfLifeSliderId = useId();

  const [newKeywordInput, setNewKeywordInput] = useState('');
  const [editingKeyword, setEditingKeyword] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDeleteKeyword, setConfirmDeleteKeyword] = useState<string | null>(null);

  const [targetKeyword, setTargetKeyword] = useState('');
  const [excludePhrase, setExcludePhrase] = useState('');
  const [testTitle, setTestTitle] = useState('');
  const [testSummary, setTestSummary] = useState('');

  const [confirmingReset, setConfirmingReset] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const adminPasswordInputId = useId();

  useEffect(() => {
    if (initialAuthEnabled !== undefined) {
      setAuthStatus({
        authEnabled: initialAuthEnabled,
        authenticated: initialAuthenticated ?? !initialAuthEnabled,
      });
    }
  }, [initialAuthEnabled, initialAuthenticated, setAuthStatus]);

  useEffect(() => {
    if (!isHydrated) {
      void hydrate();
    }
  }, [isHydrated, hydrate]);

  useEffect(() => {
    let lastSyncAt = 0;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const nowMs = Date.now();
      if (nowMs - lastSyncAt < 5_000) return;
      lastSyncAt = nowMs;
      void syncFromServer();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [syncFromServer]);

  const topKeywords = useMemo(() => {
    // Recompute whenever keywordScores changes so store subscriptions drive updates.
    return getTopKeywords(TOP_KEYWORDS_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getTopKeywords, keywordScores]);

  const maxScore = useMemo(() => Math.max(topKeywords[0]?.score ?? 1, 1), [topKeywords]);

  const activeDynamicKeywords = useMemo(() => {
    const specs = selectDynamicQuerySpecs(
      keywordScores,
      settings.maxDynamicKeywords,
      selectedLanguage
    );
    return new Set(specs.map((spec) => spec.keyword));
  }, [keywordScores, settings.maxDynamicKeywords, selectedLanguage]);

  const mutedRules = useMemo(() => rules.filter((rule) => rule.status === 'muted'), [rules]);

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

  const handleReopenOnboarding = () => {
    reopenOnboarding();
    router.push('/');
  };

  const submitNewKeywords = async () => {
    const parts = newKeywordInput
      .split(/[,\n，]+/)
      .map((item) => item.trim())
      .filter((item) => normalizeKeyword(item).length >= 2);
    if (parts.length === 0) return;

    setNewKeywordInput('');
    for (const part of parts) {
      await addManualKeyword(part);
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
    if (!normalizeKeyword(trimmed)) return;
    await renameKeyword(oldKeyword, trimmed);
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
    await deleteKeyword(keyword);
    setConfirmDeleteKeyword(null);
  };

  const submitExclusionRule = async () => {
    const trimmedPhrase = excludePhrase.trim();
    if (!trimmedPhrase) return;

    const trimmedTarget = targetKeyword.trim();
    const normTarget = trimmedTarget ? normalizeKeyword(trimmedTarget) : '';

    if (normTarget) {
      const matched = keywordScores.find((item) => normalizeKeyword(item.keyword) === normTarget);
      await addExclusionRule({
        targetKeyword: normTarget,
        targetDisplayLabel: matched?.displayLabel ?? trimmedTarget,
        excludePhrase: trimmedPhrase,
      });
    } else {
      await addExclusionRule({ excludePhrase: trimmedPhrase });
    }

    setTargetKeyword('');
    setExcludePhrase('');
  };

  const handleExclusionSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitExclusionRule();
  };

  const handleConfirmReset = async () => {
    await resetHistory();
    setConfirmingReset(false);
  };

  const canAddKeyword = normalizeKeyword(newKeywordInput).length >= 2;
  const canAddRule = excludePhrase.trim().length > 0;

  const effectiveAuthEnabled = authResolved ? authEnabled : (initialAuthEnabled ?? authEnabled);
  const effectiveAuthenticated = authResolved
    ? isAuthenticated
    : (initialAuthenticated ?? isAuthenticated);

  const handleAdminLoginSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!adminPassword || isLoggingIn) return;
    setIsLoggingIn(true);
    setLoginError(null);
    const result = await login(adminPassword);
    setIsLoggingIn(false);
    if (!result.ok) {
      setLoginError(result.error ?? '비밀번호가 올바르지 않습니다.');
    } else {
      setAdminPassword('');
    }
  };

  if (effectiveAuthEnabled && !effectiveAuthenticated) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-zinc-50 px-4 py-10 text-zinc-900 dark:bg-[#0b0b0e] dark:text-zinc-100">
        <div className="w-full max-w-sm rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-zinc-950 dark:text-white">
                zNews 관리자 로그인
              </h1>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                키워드·제외 규칙 및 설정 관리를 위해 비밀번호를 입력하세요.
              </p>
            </div>
          </div>

          <form onSubmit={handleAdminLoginSubmit} className="mt-5 space-y-3.5">
            <div>
              <label
                htmlFor={adminPasswordInputId}
                className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                비밀번호
              </label>
              <div className="relative">
                <input
                  id={adminPasswordInputId}
                  type={showAdminPassword ? 'text' : 'password'}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  placeholder="관리자 비밀번호 입력"
                  required
                  className="w-full rounded-xl border border-zinc-300 bg-zinc-50 py-2.5 pr-10 pl-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                />
                <button
                  type="button"
                  onClick={() => setShowAdminPassword((prev) => !prev)}
                  aria-label={showAdminPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  {showAdminPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {loginError && (
              <p
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200"
              >
                {loginError}
              </p>
            )}

            <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
              세션은 30일간 유지되며, 뉴스 조회 활동 시 만료일이 자동으로 연장됩니다.
            </p>

            <button
              type="submit"
              disabled={isLoggingIn || adminPassword.length === 0}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              {isLoggingIn && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>로그인</span>
            </button>
          </form>

          <div className="mt-4 border-t border-zinc-100 pt-3 text-center dark:border-zinc-800">
            <Link
              href="/"
              className="text-xs font-semibold text-zinc-500 hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-300"
            >
              ← 뉴스 피드로 돌아가기
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900 dark:bg-[#0b0b0e] dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/88 backdrop-blur-xl dark:border-zinc-800/80 dark:bg-[#0b0b0e]/88">
        <div className="mx-auto max-w-[1380px] px-2.5 py-2 sm:px-5 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Link
                href="/"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200/90 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
              >
                <span>← 뉴스 피드로 돌아가기</span>
              </Link>

              <div className="min-w-0">
                <h1 className="truncate text-sm font-extrabold tracking-tight text-zinc-950 sm:text-base dark:text-white">
                  zNews 관리자 — 키워드 &amp; 제외 필터 관리
                </h1>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleReopenOnboarding}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>초기 10개 키워드 온보딩 다시 열기</span>
              </button>

              {effectiveAuthEnabled && (
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200/90 bg-zinc-50 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>로그아웃</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] space-y-4 px-2.5 py-3.5 sm:space-y-5 sm:px-5 sm:py-5 lg:px-6">
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          <AdminStatCard
            label="활성 키워드 수"
            value={keywordScores.length}
            unit="개"
            icon={
              <Hash
                className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400"
                aria-hidden="true"
              />
            }
          />
          <AdminStatCard
            label="등록된 제외 규칙 수"
            value={exclusionRules.length}
            unit="개"
            icon={
              <FilterX
                className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400"
                aria-hidden="true"
              />
            }
          />
          <AdminStatCard
            label="숨긴 기사 수"
            value={dismissedArticleIds.length}
            unit="건"
            icon={
              <EyeOff
                className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
            }
          />
          <AdminStatCard
            label="현재 반감기"
            value={`${settings.halfLifeDays}일`}
            icon={
              <SlidersHorizontal
                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
            }
          />
        </div>

        {/* Section A: Top 30 Keyword Management */}
        <section
          aria-labelledby={topKeywordsHeadingId}
          className="rounded-xl border border-zinc-200/90 bg-white p-3.5 sm:p-5 dark:border-zinc-800/90 dark:bg-zinc-900/90"
        >
          <div className="flex flex-col gap-3 border-b border-stone-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
            <div>
              <h2
                id={topKeywordsHeadingId}
                className="text-base font-bold tracking-tight text-stone-950 dark:text-white"
              >
                Top 30 키워드 랭킹
              </h2>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                시간 감쇠 점수 상위 30개 키워드의 이름을 수정하거나, 점수 조정·고정·뮤트·영구 삭제할
                수 있습니다.
                {selectedLanguage !== 'all' && (
                  <span className="ml-1 font-medium text-indigo-600 dark:text-indigo-300">
                    (언어 필터: {selectedLanguage === 'ko' ? '한국어' : 'English'} 기준 동적 검색
                    표시)
                  </span>
                )}
              </p>
            </div>

            <form
              onSubmit={handleNewKeywordSubmit}
              className="flex w-full items-center gap-2 sm:w-auto sm:min-w-80"
            >
              <label htmlFor={newKeywordInputId} className="sr-only">
                새 키워드 추가
              </label>
              <input
                id={newKeywordInputId}
                type="text"
                value={newKeywordInput}
                onChange={(e) => setNewKeywordInput(e.target.value)}
                onKeyDown={handleNewKeywordKeyDown}
                placeholder="새 키워드 추가 (예: 아이폰18, GPT-5)"
                className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
              <button
                type="submit"
                disabled={!canAddKeyword}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-indigo-500 dark:hover:bg-indigo-400"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>추가</span>
              </button>
            </form>
          </div>

          {!isHydrated ? (
            <div className="py-10 text-center text-xs text-stone-500 dark:text-zinc-400">
              저장된 키워드 데이터를 불러오는 중입니다...
            </div>
          ) : topKeywords.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-stone-200 bg-stone-50 px-4 py-10 text-center text-xs leading-relaxed text-stone-500 dark:border-zinc-700 dark:bg-zinc-950/60 dark:text-zinc-400">
              아직 등록된 관심 키워드가 없습니다. 위 입력창에서 키워드를 추가하거나 기사를 클릭해
              보세요.
            </div>
          ) : (
            <>
              <div
                tabIndex={0}
                role="region"
                aria-labelledby={topKeywordsHeadingId}
                className="responsive-table-wrap mt-3"
              >
                <table
                  aria-label="Top 30 키워드 랭킹"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-zinc-200 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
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
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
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
                            data-label="순위"
                            className="py-2.5 pr-3 font-bold tabular-nums text-zinc-500 dark:text-zinc-400"
                          >
                            #{rank}
                          </td>

                          <td data-label="키워드" className="py-2.5 pr-4">
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editValue}
                                  onChange={(e) => setEditValue(e.target.value)}
                                  onKeyDown={(e) => handleEditKeyDown(e, item.keyword)}
                                  aria-label={`${item.displayLabel} 새 키워드 이름`}
                                  autoFocus
                                  className="min-w-36 flex-1 rounded-md border border-indigo-400 bg-white px-2.5 py-1 text-xs font-medium text-stone-900 focus:border-indigo-600 focus:outline-none dark:border-indigo-400/70 dark:bg-zinc-950 dark:text-zinc-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => void commitEditing(item.keyword)}
                                  disabled={!normalizeKeyword(editValue)}
                                  className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                                >
                                  <Check className="h-3 w-3" aria-hidden="true" />
                                  저장
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEditing}
                                  className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                                >
                                  <X className="h-3 w-3" aria-hidden="true" />
                                  취소
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-stone-900 dark:text-zinc-100">
                                  {item.displayLabel}
                                </span>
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

                          <td data-label="감쇠 점수" className="py-2.5 pr-4">
                            <div className="flex items-center gap-2">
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
                            data-label="활동"
                            className="py-2.5 pr-4 tabular-nums text-zinc-600 dark:text-zinc-400"
                          >
                            <span className="font-semibold text-stone-800 dark:text-zinc-200">
                              {item.rawEventCount}회
                            </span>
                            <span className="mx-1.5 text-stone-300 dark:text-zinc-600">·</span>
                            <time
                              dateTime={
                                Number.isFinite(item.lastInteractedAt)
                                  ? new Date(item.lastInteractedAt).toISOString()
                                  : undefined
                              }
                            >
                              {activityDate}
                            </time>
                          </td>

                          <td className="py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1">
                              {!isEditing && (
                                <button
                                  type="button"
                                  onClick={() => startEditing(item.keyword, item.displayLabel)}
                                  className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                  수정
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  void adjustKeywordBoost(item.keyword, item.displayLabel, 1)
                                }
                                aria-label={`${item.displayLabel} 점수 +1`}
                                title="점수 +1"
                                className="inline-flex items-center rounded-md border border-stone-200 bg-white px-1.5 py-1 text-[11px] font-semibold tabular-nums text-emerald-700 transition-colors hover:bg-emerald-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
                              >
                                <Plus className="h-3 w-3" aria-hidden="true" />1
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  void adjustKeywordBoost(item.keyword, item.displayLabel, -1)
                                }
                                aria-label={`${item.displayLabel} 점수 -1`}
                                title="점수 -1"
                                className="inline-flex items-center rounded-md border border-stone-200 bg-white px-1.5 py-1 text-[11px] font-semibold tabular-nums text-stone-600 transition-colors hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                              >
                                <Minus className="h-3 w-3" aria-hidden="true" />1
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  void togglePinKeyword(item.keyword, item.displayLabel)
                                }
                                aria-pressed={isPinned}
                                aria-label={
                                  isPinned
                                    ? `${item.displayLabel} 고정 해제`
                                    : `${item.displayLabel} 고정`
                                }
                                title={isPinned ? '고정 해제' : '상단 고정'}
                                className={`inline-flex items-center rounded-md border p-1 transition-colors ${
                                  isPinned
                                    ? 'border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-400/40 dark:bg-amber-500/20 dark:text-amber-200'
                                    : 'border-stone-200 bg-white text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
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
                                onClick={() => void muteKeyword(item.keyword, item.displayLabel)}
                                className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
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
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-50 dark:border-rose-400/30 dark:bg-zinc-900 dark:text-rose-300 dark:hover:bg-rose-500/15"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                  삭제
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 p-0.5 dark:border-rose-400/40 dark:bg-rose-500/15">
                                  <button
                                    type="button"
                                    onClick={() => void handleConfirmDelete(item.keyword)}
                                    className="rounded bg-rose-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-800 dark:bg-rose-500 dark:hover:bg-rose-400"
                                  >
                                    확인
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKeyword(null)}
                                    className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-stone-100 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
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

              {keywordScores.length > TOP_KEYWORDS_LIMIT && (
                <p className="mt-3 text-right text-[11px] tabular-nums text-stone-500 dark:text-zinc-400">
                  상위 {TOP_KEYWORDS_LIMIT}개 표시 중 (전체 활성 키워드 {keywordScores.length}개)
                </p>
              )}
            </>
          )}
        </section>

        {/* Section B: Exclusion Filter Rules & Live Tester */}
        <section
          aria-labelledby={exclusionHeadingId}
          className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90"
        >
          <div className="border-b border-stone-100 pb-4 dark:border-zinc-800">
            <h2
              id={exclusionHeadingId}
              className="text-base font-bold tracking-tight text-stone-950 dark:text-white"
            >
              제외 필터 규칙
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-500 dark:text-zinc-400">
              특정 키워드와 함께 특정 문구가 포함된 기사(예: 키워드 &apos;애플&apos; + 제외 문구
              &apos;주가&apos;) 또는 모든 기사에서 특정 문구(예: &apos;광고&apos;,
              &apos;협찬&apos;)를 자동으로 제외합니다.
            </p>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="space-y-4">
              <form
                onSubmit={handleExclusionSubmit}
                className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end dark:border-zinc-800 dark:bg-zinc-950/60"
              >
                <div>
                  <label
                    htmlFor={targetKeywordInputId}
                    className="mb-1 block text-[11px] font-semibold text-stone-700 dark:text-zinc-300"
                  >
                    대상 키워드 (비워두면 전체 기사 적용)
                  </label>
                  <input
                    id={targetKeywordInputId}
                    type="text"
                    list={targetDatalistId}
                    value={targetKeyword}
                    onChange={(e) => setTargetKeyword(e.target.value)}
                    placeholder="예: 애플 (선택)"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400"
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
                    className="mb-1 block text-[11px] font-semibold text-stone-700 dark:text-zinc-300"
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
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400"
                  />
                </div>

                <button
                  type="submit"
                  disabled={!canAddRule}
                  className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-indigo-500 dark:hover:bg-indigo-400"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  규칙 추가
                </button>
              </form>

              {exclusionRules.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 bg-stone-50/50 px-4 py-7 text-center text-xs text-stone-500 dark:border-zinc-700 dark:bg-zinc-950/40 dark:text-zinc-400">
                  등록된 제외 필터 규칙이 없습니다.
                </div>
              ) : (
                <ul
                  aria-label="등록된 제외 필터 규칙"
                  className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/40"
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
                          <span className="font-semibold text-stone-900 dark:text-zinc-100">
                            &quot;{rule.excludePhrase}&quot;
                          </span>
                          <span className="text-[11px] tabular-nums text-stone-400 dark:text-zinc-500">
                            {formatIsoDate(rule.createdAt)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => void deleteExclusionRule(rule.id)}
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

            <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
              <div className="mb-3 flex items-center gap-2">
                <FlaskConical
                  className="h-4 w-4 text-indigo-600 dark:text-indigo-400"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-bold tracking-tight text-stone-900 dark:text-zinc-100">
                  제외 규칙 실시간 테스트
                </h3>
              </div>

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor={testTitleInputId}
                    className="mb-1 block text-[11px] font-semibold text-stone-700 dark:text-zinc-300"
                  >
                    테스트 기사 제목
                  </label>
                  <input
                    id={testTitleInputId}
                    type="text"
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="예: 애플 주가 급락"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400"
                  />
                </div>

                <div>
                  <label
                    htmlFor={testSummaryInputId}
                    className="mb-1 block text-[11px] font-semibold text-stone-700 dark:text-zinc-300"
                  >
                    테스트 기사 요약 (선택)
                  </label>
                  <input
                    id={testSummaryInputId}
                    type="text"
                    value={testSummary}
                    onChange={(e) => setTestSummary(e.target.value)}
                    placeholder="예: 증권가 목표가 하향 조정"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-indigo-400"
                  />
                </div>

                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-lg border px-3 py-2.5 text-xs ${
                    !liveTestResult
                      ? 'border-stone-200 bg-white text-stone-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400'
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

        {/* Section C: Color Theme & Appearance Mode */}
        <section
          aria-labelledby={themeHeadingId}
          className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90"
        >
          <div className="flex flex-col gap-3 border-b border-stone-100 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
            <div>
              <h2
                id={themeHeadingId}
                className="flex items-center gap-2 text-base font-bold tracking-tight text-stone-950 dark:text-white"
              >
                <Palette
                  className="h-4 w-4 text-indigo-600 dark:text-indigo-400"
                  aria-hidden="true"
                />
                <span>컬러 테마 &amp; 외관 모드</span>
              </h2>
              <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
                선택한 컬러 테마와 라이트/다크 모드는 서버에 저장되어 웹과 모바일 앱 전체에 즉시
                적용됩니다.
              </p>
            </div>

            <div
              role="group"
              aria-label="외관 모드 선택"
              className="inline-flex shrink-0 items-center self-start rounded-xl border border-zinc-200/90 bg-zinc-100/90 p-1 sm:self-auto dark:border-zinc-800 dark:bg-zinc-950"
            >
              {THEME_MODE_OPTIONS.map((mode) => {
                const activeMode = settings.themeMode ?? DEFAULT_THEME_MODE;
                const active = activeMode === mode.id;
                const ModeIcon = mode.id === 'light' ? Sun : mode.id === 'dark' ? Moon : Monitor;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void setThemeMode(mode.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                      active
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    <ModeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{mode.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            role="group"
            aria-label="컬러 테마 선택"
            className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
          >
            {COLOR_THEME_OPTIONS.map((theme) => {
              const activeTheme = settings.colorTheme ?? DEFAULT_COLOR_THEME;
              const selected = activeTheme === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => void setColorTheme(theme.id)}
                  className={`group flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all ${
                    selected
                      ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/40 dark:border-indigo-400 dark:bg-indigo-500/15 dark:ring-indigo-400/40'
                      : 'border-zinc-200/90 bg-zinc-50/60 hover:border-zinc-300 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950/40 dark:hover:border-zinc-700 dark:hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className="h-7 w-7 rounded-full shadow-xs ring-2 ring-white dark:ring-zinc-900"
                      style={{
                        background: `linear-gradient(135deg, ${theme.swatchPrimary}, ${theme.swatchSecondary})`,
                      }}
                      aria-hidden="true"
                    />
                    {selected && (
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white dark:bg-indigo-500">
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      {theme.name}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                      {theme.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Section D: Algorithm, Muted Keywords, Dismissed Articles & History Reset */}
        <section aria-labelledby={algorithmHeadingId}>
          <h2
            id={algorithmHeadingId}
            className="mb-3 text-base font-bold tracking-tight text-stone-950 dark:text-white"
          >
            알고리즘 &amp; 차단/숨김 관리
          </h2>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor={halfLifeSliderId}
                  className="text-sm font-bold tracking-tight text-stone-900 dark:text-zinc-100"
                >
                  시간 감쇠 반감기 (H)
                </label>
                <span className="text-xs font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                  {settings.halfLifeDays}일
                </span>
              </div>

              <input
                id={halfLifeSliderId}
                type="range"
                min={MIN_HALF_LIFE_DAYS}
                max={MAX_HALF_LIFE_DAYS}
                step={1}
                value={settings.halfLifeDays}
                onChange={(e) => void setHalfLifeDays(Number(e.target.value))}
                className="w-full cursor-pointer"
              />

              <div className="mt-1 flex justify-between text-[10px] tabular-nums text-stone-500 dark:text-zinc-400">
                <span>{MIN_HALF_LIFE_DAYS}일 (빠른 반영)</span>
                <span>{MAX_HALF_LIFE_DAYS}일 (장기 취향)</span>
              </div>

              <div className="mt-3 rounded-xl bg-stone-50 px-3 py-2.5 text-[11px] text-stone-600 dark:bg-zinc-950/70 dark:text-zinc-400">
                <p className="font-mono font-medium text-stone-800 dark:text-zinc-200">
                  Score = Σ w · 0.5^(Δt / H)
                </p>
                <p className="mt-1 tabular-nums">
                  누적 상호작용 <strong className="font-semibold">{events.length}건</strong> · 최대
                  동적 검색{' '}
                  <strong className="font-semibold">{settings.maxDynamicKeywords}개</strong>
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-stone-900 dark:text-zinc-100">
                  <ShieldBan
                    className="h-4 w-4 text-stone-500 dark:text-zinc-400"
                    aria-hidden="true"
                  />
                  차단된 키워드 (뮤트)
                </h3>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
                  {mutedRules.length}개
                </span>
              </div>

              {mutedRules.length === 0 ? (
                <p className="rounded-xl border border-dashed border-stone-200 bg-stone-50/50 px-3 py-5 text-center text-xs text-stone-500 dark:border-zinc-700 dark:bg-zinc-950/40 dark:text-zinc-400">
                  차단(뮤트)된 키워드가 없습니다.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mutedRules.map((rule) => (
                    <button
                      key={rule.keyword}
                      type="button"
                      onClick={() => void unmuteKeyword(rule.keyword)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-xs font-medium text-stone-700 transition-colors hover:border-indigo-300 hover:text-indigo-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:border-indigo-400/60 dark:hover:text-indigo-300"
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

            <div className="flex flex-col justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/90">
              <div>
                <h3 className="text-sm font-bold tracking-tight text-stone-900 dark:text-zinc-100">
                  숨긴 기사 및 기록 관리
                </h3>
                <p className="mt-1.5 text-xs tabular-nums text-stone-600 dark:text-zinc-400">
                  숨긴 기사{' '}
                  <strong className="font-semibold text-stone-900 dark:text-zinc-100">
                    {dismissedArticleIds.length}건
                  </strong>
                </p>
                <button
                  type="button"
                  disabled={dismissedArticleIds.length === 0}
                  onClick={() => void clearDismissedArticles()}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 transition-colors hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  숨긴 기사 모두 복원
                </button>
              </div>

              <div className="border-t border-stone-100 pt-3 dark:border-zinc-800">
                {!confirmingReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(true)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-stone-500 transition-colors hover:bg-rose-50 hover:text-rose-700 dark:text-zinc-400 dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    관심 기록 초기화
                  </button>
                ) : (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-400/30 dark:bg-rose-500/10">
                    <p className="text-[11px] leading-relaxed font-medium text-rose-800 dark:text-rose-200">
                      북마크는 유지됩니다. 클릭·좋아요·감점 기록을 초기화할까요?
                    </p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleConfirmReset()}
                        className="flex-1 rounded-lg bg-rose-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 dark:bg-rose-500 dark:hover:bg-rose-400"
                      >
                        초기화 확인
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingReset(false)}
                        className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                      >
                        취소
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
