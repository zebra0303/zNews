// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeywordScore } from '@/domain/types';
import { DEFAULT_USER_SETTINGS } from '@/repositories/types';
import { useNewsStore } from '@/store/use-news-store';
import { useToastStore } from '@/store/use-toast-store';
import { AdminDashboard } from './admin-dashboard';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

const BASE_NOW = Date.parse('2026-12-20T03:00:00.000Z');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function resetStoreState(overrides: Partial<ReturnType<typeof useNewsStore.getState>> = {}) {
  useNewsStore.setState({
    isHydrated: true,
    events: [],
    bookmarks: [],
    rules: [],
    exclusionRules: [],
    dismissedArticleIds: [],
    settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
    keywordScores: [],
    negativeAffinities: {},
    defaultArticles: [],
    dynamicArticlesByKey: {},
    sourceStatuses: null,
    isLoadingDefault: false,
    defaultError: null,
    activeDynamicQueries: [],
    selectedCategory: 'all',
    selectedLanguage: 'all',
    activeKeywordFilter: null,
    showOnboardingOverride: false,
    ...overrides,
  });
}

async function clearBackingRepository() {
  await useNewsStore.getState().resetHistory();
  await useNewsStore.getState().clearDismissedArticles();
  const state = useNewsStore.getState();
  for (const rule of state.exclusionRules) {
    await useNewsStore.getState().deleteExclusionRule(rule.id);
  }
  for (const rule of state.rules) {
    if (rule.status === 'muted') {
      await useNewsStore.getState().unmuteKeyword(rule.keyword);
    } else if (rule.status === 'pinned') {
      await useNewsStore.getState().togglePinKeyword(rule.keyword, rule.displayLabel);
    }
  }
}

function makeKeywordScore(index: number): KeywordScore {
  return {
    keyword: `키워드${index}`,
    displayLabel: `키워드${index}`,
    score: Number((40 - index).toFixed(2)),
    rawEventCount: index,
    lastInteractedAt: BASE_NOW - index * 3_600_000,
  };
}

describe('AdminDashboard', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    mockPush.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
          'http://localhost'
        );
        if (url.pathname === '/api/feeds/search') {
          return jsonResponse({
            query: url.searchParams.get('q') ?? '',
            lang: url.searchParams.get('lang') === 'en' ? 'en' : 'ko',
            articles: [],
            fetchedAt: new Date(BASE_NOW).toISOString(),
          });
        }
        return jsonResponse({ error: 'Not found' }, 404);
      })
    );
    await clearBackingRepository();
    useToastStore.getState().clearToasts();
    resetStoreState();
  });

  afterEach(() => {
    cleanup();
    useToastStore.getState().clearToasts();
    vi.unstubAllGlobals();
  });

  it('renders up to 30 ranked keywords when 35 keywords exist in store', () => {
    const scores = Array.from({ length: 35 }, (_, idx) => makeKeywordScore(idx + 1));
    resetStoreState({
      keywordScores: scores,
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true, maxDynamicKeywords: 5 },
    });

    render(<AdminDashboard />);

    const table = screen.getByRole('table', { name: 'Top 30 키워드 랭킹' });
    const rows = within(table).getAllByRole('row');
    // 1 header row + 30 data rows
    expect(rows).toHaveLength(31);

    expect(within(table).getByText('#1')).toBeInTheDocument();
    expect(within(table).getByText('키워드1')).toBeInTheDocument();
    expect(within(table).getByText('#30')).toBeInTheDocument();
    expect(within(table).getByText('키워드30')).toBeInTheDocument();
    expect(within(table).queryByText('#31')).not.toBeInTheDocument();
    expect(within(table).queryByText('키워드31')).not.toBeInTheDocument();
  });

  it('renames a keyword inline from 아이폰18 to iPhone 18 Pro and updates the table', async () => {
    await useNewsStore.getState().addManualKeyword('아이폰18');
    resetStoreState({
      isHydrated: true,
      events: useNewsStore.getState().events,
      rules: useNewsStore.getState().rules,
      keywordScores: useNewsStore.getState().keywordScores,
    });

    render(<AdminDashboard />);

    const table = screen.getByRole('table', { name: 'Top 30 키워드 랭킹' });
    const targetRow = within(table).getByText('아이폰18').closest('tr');
    expect(targetRow).not.toBeNull();

    fireEvent.click(within(targetRow!).getByRole('button', { name: '수정' }));

    const editInput = within(targetRow!).getByRole('textbox');
    expect(editInput).toHaveValue('아이폰18');

    fireEvent.change(editInput, { target: { value: 'iPhone 18 Pro' } });
    fireEvent.click(within(targetRow!).getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(within(table).getByText('iPhone 18 Pro')).toBeInTheDocument();
    });
    expect(within(table).queryByText('아이폰18')).not.toBeInTheDocument();
  });

  it('deletes a keyword permanently from the Top 30 list after confirmation', async () => {
    await useNewsStore.getState().addManualKeyword('삭제대상키워드');
    await useNewsStore.getState().addManualKeyword('유지대상키워드');

    render(<AdminDashboard />);

    const table = screen.getByRole('table', { name: 'Top 30 키워드 랭킹' });
    const targetRow = within(table).getByText('삭제대상키워드').closest('tr');
    expect(targetRow).not.toBeNull();

    fireEvent.click(within(targetRow!).getByRole('button', { name: '삭제' }));
    fireEvent.click(within(targetRow!).getByRole('button', { name: '확인' }));

    await waitFor(() => {
      expect(within(table).queryByText('삭제대상키워드')).not.toBeInTheDocument();
    });
    expect(within(table).getByText('유지대상키워드')).toBeInTheDocument();
  });

  it('adds a conditional exclusion rule, reflects it in the live tester, and deletes it', async () => {
    await useNewsStore.getState().addManualKeyword('애플');

    render(<AdminDashboard />);

    const targetInput = screen.getByLabelText(/대상 키워드/);
    const phraseInput = screen.getByLabelText('제외할 문구');

    fireEvent.change(targetInput, { target: { value: '애플' } });
    fireEvent.change(phraseInput, { target: { value: '주가' } });
    fireEvent.click(screen.getByRole('button', { name: '규칙 추가' }));

    const rulesList = await screen.findByRole('list', { name: '등록된 제외 필터 규칙' });
    await waitFor(() => {
      expect(within(rulesList).getByText(/조건부: 애플/)).toBeInTheDocument();
      expect(within(rulesList).getByText(/"주가"/)).toBeInTheDocument();
    });

    const exclusionSection = screen
      .getByRole('heading', { name: '제외 필터 규칙' })
      .closest('section')!;
    const testTitleInput = within(exclusionSection).getByLabelText('테스트 기사 제목');

    fireEvent.change(testTitleInput, { target: { value: '애플 주가 급락' } });
    expect(within(exclusionSection).getByRole('status')).toHaveTextContent('제외됨');

    fireEvent.change(testTitleInput, { target: { value: '애플 M5 발표' } });
    expect(within(exclusionSection).getByRole('status')).toHaveTextContent('통과');

    const ruleItem = within(rulesList)
      .getByText(/"주가"/)
      .closest('li');
    expect(ruleItem).not.toBeNull();
    fireEvent.click(within(ruleItem!).getByRole('button', { name: '삭제' }));

    await waitFor(() => {
      expect(screen.queryByRole('list', { name: '등록된 제외 필터 규칙' })).not.toBeInTheDocument();
    });

    fireEvent.change(testTitleInput, { target: { value: '애플 주가 급락' } });
    expect(within(exclusionSection).getByRole('status')).toHaveTextContent('통과');
  });

  it('reopens onboarding and navigates back to / when clicking the header shortcut', () => {
    render(<AdminDashboard />);

    expect(screen.getByRole('link', { name: /뉴스 피드로 돌아가기/ })).toHaveAttribute('href', '/');

    fireEvent.click(screen.getByRole('button', { name: '초기 10개 키워드 온보딩 다시 열기' }));

    expect(useNewsStore.getState().showOnboardingOverride).toBe(true);
    expect(mockPush).toHaveBeenCalledWith('/');
  });

  it('allows selecting a color theme and appearance mode and applies them to documentElement', async () => {
    render(<AdminDashboard />);

    const emeraldBtn = screen.getByRole('button', { name: /에메랄드/ });
    fireEvent.click(emeraldBtn);

    await waitFor(() => {
      expect(useNewsStore.getState().settings.colorTheme).toBe('emerald');
      expect(document.documentElement.dataset.colorTheme).toBe('emerald');
    });

    const darkBtn = screen.getByRole('button', { name: '다크' });
    fireEvent.click(darkBtn);

    await waitFor(() => {
      expect(useNewsStore.getState().settings.themeMode).toBe('dark');
      expect(document.documentElement.dataset.themeMode).toBe('dark');
    });
  });

  it('opens @zebra/core ConfirmModal before resetting history and displays toast feedback via ToastContainer', async () => {
    await useNewsStore.getState().addManualKeyword('양자암호');
    useToastStore.getState().clearToasts();

    render(<AdminDashboard />);

    fireEvent.click(screen.getByRole('button', { name: '관심 기록 초기화' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('관심 기록 초기화')).toBeInTheDocument();

    // Cancelling preserves events
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(useNewsStore.getState().events.length).toBeGreaterThan(0);

    // Confirming clears events and triggers @zebra/core ToastContainer status notice
    fireEvent.click(screen.getByRole('button', { name: '관심 기록 초기화' }));
    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '초기화 확인' }));

    await waitFor(() => {
      expect(useNewsStore.getState().events).toHaveLength(0);
      expect(screen.getByText('관심 기록이 초기화되었습니다.')).toBeInTheDocument();
    });
  });

  it('renders account security section, quick-jump link, and supports password change', async () => {
    const initialUser = {
      id: 'u-madgf',
      username: 'madgf',
      email: 'zebra0303@gmail.com',
      role: 'admin' as const,
      mustChangePassword: true,
      hasPassword: true,
      hasGoogleLinked: true,
      createdAt: BASE_NOW,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
          'http://localhost'
        );
        if (url.pathname === '/api/auth/password') {
          return jsonResponse({
            ok: true,
            user: { ...initialUser, mustChangePassword: false },
          });
        }
        return jsonResponse({ error: 'Not found' }, 404);
      })
    );

    render(<AdminDashboard initialUser={initialUser} />);

    const jumpNav = screen.getByRole('navigation', { name: '관리자 섹션 바로가기' });
    expect(within(jumpNav).getByRole('link', { name: '계정 · 비밀번호' })).toHaveAttribute(
      'href',
      '#admin-account'
    );
    const accountSection = document.getElementById('admin-account');
    expect(accountSection).not.toBeNull();
    expect(within(accountSection!).getByText('madgf')).toBeInTheDocument();
    expect(within(accountSection!).getByText('zebra0303@gmail.com')).toBeInTheDocument();
    expect(within(accountSection!).getByText('연결됨')).toBeInTheDocument();
    expect(within(accountSection!).getByText(/임시 비밀번호를 사용 중/)).toBeInTheDocument();

    fireEvent.change(within(accountSection!).getByLabelText('현재 비밀번호'), {
      target: { value: '1234' },
    });
    fireEvent.change(within(accountSection!).getByLabelText('새 비밀번호'), {
      target: { value: 'new-secret-1234' },
    });
    fireEvent.change(within(accountSection!).getByLabelText('새 비밀번호 확인'), {
      target: { value: 'new-secret-1234' },
    });
    fireEvent.click(within(accountSection!).getByRole('button', { name: '비밀번호 변경' }));

    await waitFor(() => {
      expect(useNewsStore.getState().currentUser?.mustChangePassword).toBe(false);
    });
    expect(within(accountSection!).queryByText(/임시 비밀번호를 사용 중/)).not.toBeInTheDocument();
  });

  it('renders mobile quick-jump navigation links matching all admin dashboard section anchors', () => {
    render(<AdminDashboard />);

    const jumpNav = screen.getByRole('navigation', { name: '관리자 섹션 바로가기' });
    expect(within(jumpNav).getByRole('link', { name: 'Top 30 키워드' })).toHaveAttribute(
      'href',
      '#admin-keywords'
    );
    expect(within(jumpNav).getByRole('link', { name: '제외 규칙' })).toHaveAttribute(
      'href',
      '#admin-exclusions'
    );
    expect(within(jumpNav).getByRole('link', { name: '테마 · 외관' })).toHaveAttribute(
      'href',
      '#admin-theme'
    );
    expect(within(jumpNav).getByRole('link', { name: '알고리즘' })).toHaveAttribute(
      'href',
      '#admin-algorithm'
    );

    expect(document.getElementById('admin-keywords')).not.toBeNull();
    expect(document.getElementById('admin-exclusions')).not.toBeNull();
    expect(document.getElementById('admin-theme')).not.toBeNull();
    expect(document.getElementById('admin-algorithm')).not.toBeNull();
  });

  it('defers half-life decay updates until clicking 반감기 적용 to avoid slider drag lag', async () => {
    render(<AdminDashboard />);

    const algorithmSection = document.getElementById('admin-algorithm');
    expect(algorithmSection).not.toBeNull();

    const slider = within(algorithmSection!).getByLabelText('시간 감쇠 반감기 (H)');
    expect(useNewsStore.getState().settings.halfLifeDays).toBe(21);

    // Dragging slider only updates local draft without mutating the store yet
    fireEvent.change(slider, { target: { value: '30' } });
    expect(useNewsStore.getState().settings.halfLifeDays).toBe(21);

    const applyButton = within(algorithmSection!).getByRole('button', { name: '반감기 적용' });
    expect(applyButton).toBeEnabled();

    fireEvent.click(applyButton);

    await waitFor(() => {
      expect(useNewsStore.getState().settings.halfLifeDays).toBe(30);
    });
  });
});
