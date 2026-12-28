// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGE_COOKIE_NAME, SORT_ORDER_COOKIE_NAME } from '@/domain/preferences-cookie';
import type { Article, DefaultFeedsResponse, SearchFeedsResponse } from '@/domain/types';
import { DEFAULT_USER_SETTINGS } from '@/repositories/types';
import { useNewsStore } from '@/store/use-news-store';
import { useToastStore } from '@/store/use-toast-store';
import { ZNewsApp } from './znews-app';

const BASE_NOW = Date.parse('2026-12-20T03:00:00.000Z');

function makeArticle(overrides: Partial<Article> & Pick<Article, 'id' | 'title'>): Article {
  return {
    id: overrides.id,
    title: overrides.title,
    summary: overrides.summary ?? `${overrides.title} 요약 내용입니다.`,
    url: overrides.url ?? `https://example.com/${overrides.id}`,
    source: overrides.source ?? 'google-news-ko',
    sourceLabel: overrides.sourceLabel ?? 'Google News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'ko',
    publishedAt: overrides.publishedAt ?? new Date(BASE_NOW - 30 * 60 * 1000).toISOString(),
    keywords: overrides.keywords ?? [],
    originKeyword: overrides.originKeyword,
    imageUrl: overrides.imageUrl,
  };
}

function makeDefaultResponse(articles: Article[]): DefaultFeedsResponse {
  return {
    articles,
    sourceStatuses: {
      hn: { ok: true, count: articles.filter((a) => a.source === 'hn').length },
      arxiv: { ok: true, count: articles.filter((a) => a.source === 'arxiv').length },
      quanta: { ok: true, count: articles.filter((a) => a.source === 'quanta').length },
      googleNewsKo: {
        ok: true,
        count: articles.filter((a) => a.source === 'google-news-ko').length,
      },
    },
    fetchedAt: new Date(BASE_NOW).toISOString(),
  };
}

function makeSearchResponse(
  query: string,
  lang: 'ko' | 'en',
  articles: Article[]
): SearchFeedsResponse {
  return {
    query,
    lang,
    articles,
    fetchedAt: new Date(BASE_NOW).toISOString(),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function toRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

describe('ZNewsApp', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = `${SORT_ORDER_COOKIE_NAME}=; Path=/; Max-Age=0`;
    document.cookie = `${LANGUAGE_COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  afterEach(() => {
    cleanup();
    useToastStore.getState().clearToasts();
    vi.unstubAllGlobals();
  });

  it('shows onboarding modal for first-time visitors, searches submitted keywords, closes modal, and renders fetched articles', async () => {
    const requestedSearchQueries: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(toRequestUrl(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(
          makeDefaultResponse([
            makeArticle({
              id: 'default-1',
              title: '기본 테크 브리핑',
              keywords: ['테크'],
            }),
          ])
        );
      }
      if (url.pathname === '/api/feeds/search') {
        const q = url.searchParams.get('q') ?? '';
        const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'ko';
        requestedSearchQueries.push(q);

        if (q === '아이폰18') {
          return jsonResponse(
            makeSearchResponse(q, lang, [
              makeArticle({
                id: 'iphone-18-news',
                title: '아이폰18 카메라 모듈 대규모 업그레이드 전망',
                keywords: ['아이폰18', '카메라'],
                originKeyword: '아이폰18',
              }),
            ])
          );
        }
        return jsonResponse(
          makeSearchResponse(q, lang, [
            makeArticle({
              id: 'gpt-5-news',
              title: 'GPT-5 Reasoning Benchmarks Published',
              language: 'en',
              source: 'google-news-en',
              keywords: ['GPT-5'],
              originKeyword: 'GPT-5',
            }),
          ])
        );
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    // Ensure fresh unhydrated state so hydrate() loads the empty repository.
    useNewsStore.setState({
      isHydrated: false,
      events: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: false },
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
    });

    render(<ZNewsApp />);

    const heading = await screen.findByText('관심 키워드로 맞춤 뉴스 시작하기');
    const dialog = heading.closest('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveAttribute('closedby', 'any');

    const input = within(dialog!).getByPlaceholderText(/아이폰18/);
    const addButton = within(dialog!).getByRole('button', { name: '추가' });

    fireEvent.change(input, { target: { value: '아이폰18' } });
    fireEvent.click(addButton);

    fireEvent.change(input, { target: { value: 'GPT-5' } });
    fireEvent.click(addButton);

    expect(within(dialog!).getByText('2 / 10')).toBeInTheDocument();

    const submitButton = within(dialog!).getByRole('button', {
      name: '이 키워드로 시작하기 (2개)',
    });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(requestedSearchQueries).toEqual(expect.arrayContaining(['아이폰18', 'GPT-5']));
    });

    await waitFor(() => {
      expect(screen.queryByText('관심 키워드로 맞춤 뉴스 시작하기')).not.toBeVisible();
    });

    expect(
      await screen.findByText('아이폰18 카메라 모듈 대규모 업그레이드 전망')
    ).toBeInTheDocument();
  });

  it('immediately hides an article when clicking 관심 없음', async () => {
    const targetArticle = makeArticle({
      id: 'dismiss-target',
      title: '숨길 광고성 기사 제목',
      keywords: ['마케팅'],
    });
    const keepArticle = makeArticle({
      id: 'keep-article',
      title: '남아 있어야 할 양자컴퓨터 뉴스',
      keywords: ['양자컴퓨터'],
    });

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
      defaultArticles: [targetArticle, keepArticle],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([targetArticle, keepArticle]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('숨길 광고성 기사 제목').closest('article');
    expect(card).not.toBeNull();

    fireEvent.click(within(card!).getByRole('button', { name: /관심 없음/ }));

    await waitFor(() => {
      expect(screen.queryByText('숨길 광고성 기사 제목')).not.toBeInTheDocument();
    });
    expect(screen.getByText('남아 있어야 할 양자컴퓨터 뉴스')).toBeInTheDocument();
  });

  it('hides matching articles immediately when applying an inline 문구 제외 rule', async () => {
    const stockArticleA = makeArticle({
      id: 'stock-a',
      title: '아이폰18 출시 기대에 관련주 주가 급등',
      summary: '부품주 주가 변동성이 커졌습니다.',
      keywords: ['아이폰18', '주가'],
    });
    const stockArticleB = makeArticle({
      id: 'stock-b',
      title: '아이폰18 부품 공급사 주가 분석',
      summary: '증권가 주가 전망 요약',
      keywords: ['아이폰18', '공급망'],
    });
    const techArticle = makeArticle({
      id: 'iphone-tech',
      title: '아이폰18 신규 공정 칩셋 성능 벤치마크',
      summary: '전성비와 GPU 성능이 대폭 개선되었습니다.',
      keywords: ['아이폰18', '칩셋'],
    });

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
      defaultArticles: [stockArticleA, stockArticleB, techArticle],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([stockArticleA, stockArticleB, techArticle])
        .sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('아이폰18 출시 기대에 관련주 주가 급등').closest('article');
    expect(card).not.toBeNull();

    fireEvent.click(within(card!).getByRole('button', { name: /문구 제외/ }));

    const targetSelect = within(card!).getByLabelText('대상 키워드');
    expect(targetSelect).toHaveValue('아이폰18');

    const phraseInput = within(card!).getByLabelText('제외할 문구');
    fireEvent.change(phraseInput, { target: { value: '주가' } });

    fireEvent.click(within(card!).getByRole('button', { name: '규칙 적용 & 숨기기' }));

    await waitFor(() => {
      expect(screen.queryByText('아이폰18 출시 기대에 관련주 주가 급등')).not.toBeInTheDocument();
      expect(screen.queryByText('아이폰18 부품 공급사 주가 분석')).not.toBeInTheDocument();
    });

    expect(screen.getByText('아이폰18 신규 공정 칩셋 성능 벤치마크')).toBeInTheDocument();
    expect(useNewsStore.getState().negativeAffinities['아이폰18']).toBeUndefined();
  });

  it('shows 검색 활성 badge only for keywords active under the selected language filter', () => {
    const nowMs = Date.now();
    useNewsStore.setState({
      isHydrated: true,
      events: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true, maxDynamicKeywords: 1 },
      keywordScores: [
        {
          keyword: '아이폰18',
          displayLabel: '아이폰18',
          score: 5.0,
          rawEventCount: 2,
          lastInteractedAt: nowMs,
        },
        {
          keyword: 'gpt-5',
          displayLabel: 'GPT-5',
          score: 3.0,
          rawEventCount: 1,
          lastInteractedAt: nowMs,
        },
      ],
      negativeAffinities: {},
      defaultArticles: [],
      dynamicArticlesByKey: {},
      sourceStatuses: null,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'en',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const sidebar = screen.getByRole('complementary', { name: '관심사 및 설정' });
    const koreanItem = within(sidebar).getByText('아이폰18').closest('li');
    const englishItem = within(sidebar).getByText('GPT-5').closest('li');

    expect(koreanItem).not.toBeNull();
    expect(englishItem).not.toBeNull();
    expect(within(koreanItem!).queryByText('검색 활성')).not.toBeInTheDocument();
    expect(within(englishItem!).getByText('검색 활성')).toBeInTheDocument();
  });

  it('renders an Admin link pointing to /admin in the header', () => {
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
    });

    render(<ZNewsApp />);

    const header = screen.getByRole('banner');
    const adminLink = within(header).getByRole('link', { name: /관리자/ });
    expect(adminLink).toHaveAttribute('href', '/admin');
  });

  it('renders a thumbnail when imageUrl is valid, hides it on load error, and omits it when absent', () => {
    const withImage = makeArticle({
      id: 'with-img',
      title: '이미지가 있는 기사 제목',
      imageUrl: 'https://cdn.example.com/hero.jpg',
    });
    const withoutImage = makeArticle({
      id: 'without-img',
      title: '이미지가 없는 기사 제목',
    });
    const unsafeImage = makeArticle({
      id: 'unsafe-img',
      title: '안전하지 않은 이미지 기사',
      imageUrl: 'javascript:alert(1)',
    });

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
      defaultArticles: [withImage, withoutImage, unsafeImage],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([withImage, withoutImage, unsafeImage]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const cardWithImage = screen.getByText('이미지가 있는 기사 제목').closest('article')!;
    const cardWithoutImage = screen.getByText('이미지가 없는 기사 제목').closest('article')!;
    const cardUnsafeImage = screen.getByText('안전하지 않은 이미지 기사').closest('article')!;

    const img = cardWithImage.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'https://cdn.example.com/hero.jpg');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');

    expect(cardWithoutImage.querySelector('img')).toBeNull();
    expect(cardUnsafeImage.querySelector('img')).toBeNull();

    // Image load error hides the thumbnail cleanly
    fireEvent.error(img!);
    expect(cardWithImage.querySelector('img')).toBeNull();
  });

  it('hides redundant summary text when summary matches the article title', () => {
    const redundant = makeArticle({
      id: 'redundant-summary',
      title: '제목과 완전히 같은 요약 기사',
      summary: '제목과 완전히 같은 요약 기사',
    });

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
      defaultArticles: [redundant],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([redundant]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('제목과 완전히 같은 요약 기사').closest('article')!;
    expect(card.querySelector('p')).toBeNull();
  });

  it('persists sort order and language header filters in cookies and restores them on hydrate', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(toRequestUrl(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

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
      sourceStatuses: makeDefaultResponse([]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    const { unmount } = render(<ZNewsApp />);

    fireEvent.click(screen.getByRole('button', { name: '최신순' }));
    fireEvent.click(screen.getByRole('button', { name: '한국어' }));

    expect(document.cookie).toContain('znews_sort=latest');
    expect(document.cookie).toContain('znews_lang=ko');
    unmount();

    // Simulate reopening page in a fresh unhydrated state
    useNewsStore.setState({
      isHydrated: false,
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
    });

    render(<ZNewsApp initialSortOrder="latest" initialLanguage="ko" />);

    expect(screen.getByRole('button', { name: '최신순' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '한국어' })).toHaveAttribute('aria-pressed', 'true');

    await waitFor(() => {
      expect(useNewsStore.getState().isHydrated).toBe(true);
    });
    expect(useNewsStore.getState().selectedSortOrder).toBe('latest');
    expect(useNewsStore.getState().selectedLanguage).toBe('ko');
  });

  it('marks an article with 조회됨 badge and data-read="true" immediately when clicked', async () => {
    const article = makeArticle({
      id: 'read-test',
      title: '클릭 후 조회됨으로 표시될 기사',
      keywords: ['AI'],
    });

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
      defaultArticles: [article],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([article]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('클릭 후 조회됨으로 표시될 기사').closest('article')!;
    expect(card).toHaveAttribute('data-read', 'false');
    expect(within(card).queryByText('조회됨')).not.toBeInTheDocument();

    const headlineLink = within(card).getByRole('link', { name: '클릭 후 조회됨으로 표시될 기사' });
    fireEvent.click(headlineLink);

    await waitFor(() => {
      expect(card).toHaveAttribute('data-read', 'true');
      expect(within(card).getByText('조회됨')).toBeInTheDocument();
    });
  });

  it('opens and closes MobileInterestDrawer via header 관심사 button without open:flex dialog collapse', async () => {
    useNewsStore.setState({
      isHydrated: true,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: [],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const openBtn = screen.getByRole('button', { name: /관심사/i });
    fireEvent.click(openBtn);

    const drawerHeading = await screen.findByText('관심사 및 필터 설정');
    const dialog = drawerHeading.closest('dialog')!;
    expect(dialog).toHaveAttribute('open');
    expect(dialog.className).toContain('fixed');
    expect(dialog.className).not.toContain('open:flex');

    const closeBtn = within(dialog).getByRole('button', { name: '닫기' });
    fireEvent.click(closeBtn);

    await waitFor(() => {
      expect(dialog).not.toHaveAttribute('open');
    });
  });

  it('opens LoginModal when an unauthenticated user tries to like or change settings, and unlocks on valid login', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(toRequestUrl(input), 'http://localhost');
      if (url.pathname === '/api/auth/login') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { password?: string };
        if (body.password === 'secret123') {
          return jsonResponse({ ok: true, authEnabled: true, authenticated: true });
        }
        return jsonResponse({ error: '비밀번호가 올바르지 않습니다.' }, 401);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const sample = makeArticle({
      id: 'auth-test-1',
      title: '인증 테스트 기사',
      keywords: ['AI'],
    });

    useNewsStore.setState({
      isHydrated: true,
      authEnabled: true,
      isAuthenticated: false,
      isLoginModalOpen: false,
      loginModalMessage: null,
      events: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: [sample],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([sample]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      showOnboardingOverride: false,
    });

    render(<ZNewsApp initialAuthEnabled={true} initialAuthenticated={false} />);

    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: '로그인' })).toBeInTheDocument();

    const card = screen.getByText('인증 테스트 기사').closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: /좋아요/ }));

    const modalHeading = await screen.findByText('관리자 로그인');
    const dialog = modalHeading.closest('dialog')!;
    expect(dialog).toHaveAttribute('open');
    expect(useNewsStore.getState().events).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText('비밀번호'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '로그인' }));

    await waitFor(() => {
      expect(useNewsStore.getState().isAuthenticated).toBe(true);
      expect(dialog).not.toHaveAttribute('open');
      // Pending like action is automatically replayed after login
      expect(
        useNewsStore
          .getState()
          .events.some((e) => e.articleId === 'auth-test-1' && e.type === 'like')
      ).toBe(true);
    });
    expect(within(header).getByRole('button', { name: '로그아웃' })).toBeInTheDocument();
  });

  it('filters visible articles live via the feed search bar and clears cleanly', async () => {
    const articles = [
      makeArticle({
        id: 'search-a',
        title: '엔비디아 차세대 AI 가속기 공개',
        sourceLabel: '전자신문',
        keywords: ['엔비디아'],
      }),
      makeArticle({
        id: 'search-b',
        title: '우주망원경으로 관측한 외계 행성',
        sourceLabel: 'Quanta Magazine',
        keywords: ['우주망원경'],
      }),
    ];

    useNewsStore.setState({
      isHydrated: true,
      authEnabled: false,
      isAuthenticated: true,
      events: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: articles,
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse(articles).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
    });

    render(<ZNewsApp />);

    const searchInput = screen.getByLabelText('피드 내 기사 검색');
    fireEvent.change(searchInput, { target: { value: '엔비디아' } });

    expect(screen.getByText('엔비디아 차세대 AI 가속기 공개')).toBeInTheDocument();
    expect(screen.queryByText('우주망원경으로 관측한 외계 행성')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));
    expect(screen.getByText('우주망원경으로 관측한 외계 행성')).toBeInTheDocument();
  });

  it('supports boolean expression syntax in both manual keyword input (with live preview) and feed search bar', async () => {
    const requestedQueries: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(toRequestUrl(input), 'http://localhost');
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      if (url.pathname === '/api/feeds/search') {
        const q = url.searchParams.get('q') ?? '';
        requestedQueries.push(q);
        return jsonResponse(makeSearchResponse(q, 'ko', []));
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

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
      defaultArticles: [
        makeArticle({
          id: 'xian-ok',
          title: '중국 시안 반도체 공장 투자 확대',
          summary: '산시성 시안 현지 라인 증설',
          keywords: ['반도체'],
        }),
        makeArticle({
          id: 'seoan-ok',
          title: '서안 고대 유적지 복원 완료',
          summary: '중국 문화유산 보존 프로젝트',
          keywords: ['문화'],
        }),
        makeArticle({
          id: 'chae-excluded',
          title: '배우 채서안, 중국 시안 방문',
          summary: '현지 인터뷰 진행',
          keywords: ['연예'],
        }),
        makeArticle({
          id: 'draft-excluded',
          title: '서울시 정책 시안 발표',
          summary: '시민 의견 수렴',
          keywords: ['정책'],
        }),
      ],
      dynamicArticlesByKey: {},
      sourceStatuses: null,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
      isLoginModalOpen: false,
      loginModalMessage: null,
    });

    render(<ZNewsApp />);

    // 1. Feed quick search bar evaluates boolean expression live
    const searchInput = screen.getByLabelText('피드 내 기사 검색');
    fireEvent.change(searchInput, { target: { value: '(시안|서안)&중국 -채서안' } });

    expect(screen.getByText('조건식 해석')).toBeInTheDocument();
    expect(screen.getByText('중국 시안 반도체 공장 투자 확대')).toBeInTheDocument();
    expect(screen.getByText('서안 고대 유적지 복원 완료')).toBeInTheDocument();
    expect(screen.queryByText('배우 채서안, 중국 시안 방문')).not.toBeInTheDocument();
    expect(screen.queryByText('서울시 정책 시안 발표')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));

    // 2. Manual keyword registration shows live preview, blocks invalid expression, and registers valid one
    const sidebar = screen.getByRole('complementary', { name: '관심사 및 설정' });
    const keywordInput = within(sidebar).getByLabelText('관심 키워드 추가');
    const addBtn = within(sidebar).getByRole('button', { name: '키워드 추가' });

    fireEvent.change(keywordInput, { target: { value: '-채서안' } });
    expect(
      within(sidebar).getByText('포함할 검색어를 1개 이상 입력해 주세요.')
    ).toBeInTheDocument();
    expect(addBtn).toBeDisabled();

    fireEvent.change(keywordInput, { target: { value: '(시안|서안)&중국 -채서안' } });
    expect(within(sidebar).getByText('조건식 해석')).toBeInTheDocument();
    expect(within(sidebar).getByText('제외:채서안')).toBeInTheDocument();
    expect(addBtn).not.toBeDisabled();

    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(within(sidebar).getByText('(시안|서안)&중국 -채서안')).toBeInTheDocument();
      expect(within(sidebar).getByText('조건식')).toBeInTheDocument();
    });
    expect(requestedQueries).toContain('(시안|서안)&중국 -채서안');
  });

  it('saves an article for offline reading and opens the built-in Offline Reader modal when offline', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(toRequestUrl(input), 'http://localhost');
      if (url.pathname === '/api/articles/reader') {
        return jsonResponse({
          contents: {
            'offline-art-1': {
              paragraphs: [
                '오프라인에서도 읽을 수 있는 첫 번째 추출 문단입니다.',
                '비행기 모드에서도 깔끔하게 표시되는 두 번째 문단입니다.',
              ],
              byline: '홍길동 기자',
              fallbackOnly: false,
            },
          },
        });
      }
      if (url.pathname === '/api/feeds/default') {
        return jsonResponse(makeDefaultResponse([]));
      }
      return jsonResponse({ error: 'Not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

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
      offlineArticlesById: {},
      savingOfflineIds: [],
      isBatchSavingOffline: false,
      defaultArticles: [
        makeArticle({
          id: 'offline-art-1',
          title: '오프라인 저장 테스트용 AI 뉴스',
          summary: '기사 요약입니다.',
          keywords: ['AI'],
        }),
      ],
      dynamicArticlesByKey: {},
      sourceStatuses: null,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
      isLoginModalOpen: false,
      loginModalMessage: null,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('오프라인 저장 테스트용 AI 뉴스').closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: '저장' }));

    await waitFor(() => {
      expect(within(card).getByRole('button', { name: '리더' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '오프라인 (1)' })).toBeInTheDocument();
    });

    // Simulate going offline and clicking the article headline
    const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      fireEvent(window, new Event('offline'));
      await waitFor(() => {
        expect(
          screen.getByText(/오프라인 모드 · 저장된 피드와 오프라인 기사 1건/)
        ).toBeInTheDocument();
      });

      fireEvent.click(within(card).getByRole('link', { name: '오프라인 저장 테스트용 AI 뉴스' }));

      await waitFor(() => {
        expect(
          screen.getByText('오프라인에서도 읽을 수 있는 첫 번째 추출 문단입니다.')
        ).toBeInTheDocument();
        expect(
          screen.getByText('비행기 모드에서도 깔끔하게 표시되는 두 번째 문단입니다.')
        ).toBeInTheDocument();
      });
    } finally {
      onLineSpy.mockRestore();
      fireEvent(window, new Event('online'));
    }
  });

  it('renders Editorial Briefing lead hero for the top story and toggles the sidebar algorithm settings accordion', async () => {
    const articles = [
      makeArticle({
        id: 'lead-1',
        title: '리드 스토리 대표 브리핑 기사',
        imageUrl: 'https://cdn.example.com/lead.jpg',
        keywords: ['AI'],
      }),
      makeArticle({
        id: 'stream-2',
        title: '두 번째 에디토리얼 스트림 기사',
        keywords: ['테크'],
      }),
    ];

    useNewsStore.setState({
      isHydrated: true,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: articles,
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse(articles).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
      isLoginModalOpen: false,
      loginModalMessage: null,
    });

    render(<ZNewsApp />);

    // Lead story displays editorial briefing eyebrow badge; second story renders as hairline stream row
    const leadCard = screen.getByText('리드 스토리 대표 브리핑 기사').closest('article')!;
    const secondCard = screen.getByText('두 번째 에디토리얼 스트림 기사').closest('article')!;
    expect(within(leadCard).getByText('Lead Story')).toBeInTheDocument();
    expect(within(secondCard).queryByText('Lead Story')).not.toBeInTheDocument();

    // Header integrates the single feed search input directly inside banner
    const header = screen.getByRole('banner');
    expect(within(header).getByLabelText('피드 내 기사 검색')).toBeInTheDocument();

    // Sidebar algorithm settings accordion starts collapsed and expands on click
    const sidebar = screen.getByRole('complementary', { name: '관심사 및 설정' });
    const toggleBtn = within(sidebar).getByRole('button', { name: /알고리즘 · 제외 규칙 설정/ });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    expect(within(sidebar).queryByLabelText('시간 감쇠 반감기 (H)')).not.toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(within(sidebar).getByLabelText('시간 감쇠 반감기 (H)')).toBeInTheDocument();
  });

  it('renders notifications via @zebra/core ToastContainer and allows dismissal', async () => {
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
      sourceStatuses: makeDefaultResponse([]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
    });

    render(<ZNewsApp />);

    useNewsStore.getState().showToast('테스트 알림 메시지', 'success');

    expect(await screen.findByText('테스트 알림 메시지')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '알림 닫기' }));

    await waitFor(() => {
      expect(screen.queryByText('테스트 알림 메시지')).not.toBeInTheDocument();
    });
  });

  it('pins header utility buttons (새로고침 to 관심사) on row 1 beside the zNews title with accessible labels', () => {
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
      sourceStatuses: makeDefaultResponse([]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: true,
      isAuthenticated: false,
      authResolved: true,
    });

    render(<ZNewsApp initialAuthEnabled={true} initialAuthenticated={false} />);

    const mastheadRow = screen.getByTestId('header-masthead-row');
    const utilityActions = screen.getByTestId('header-utility-actions');

    expect(mastheadRow.className).toContain('grid');
    expect(mastheadRow.className).not.toContain('flex-wrap');
    expect(utilityActions.className).toContain('row-start-1');
    expect(utilityActions.className).toContain('col-start-2');

    // All utility buttons keep accessible labels even when compact icons are shown on narrow viewports
    expect(within(utilityActions).getByRole('button', { name: '새로고침' })).toBeInTheDocument();
    expect(within(utilityActions).getByRole('link', { name: '관리자' })).toBeInTheDocument();
    expect(within(utilityActions).getByRole('button', { name: '로그인' })).toBeInTheDocument();
    expect(within(utilityActions).getByRole('button', { name: /관심사/ })).toBeInTheDocument();
    expect(within(utilityActions).getByRole('button', { name: '검색 열기' })).toBeInTheDocument();
    expect(within(utilityActions).getByRole('button', { name: '더보기 메뉴' })).toBeInTheDocument();
  });

  it('supports Option A mobile header interactions: on-demand search toggle, filter bottom sheet, and quick theme mode in more sheet', async () => {
    useNewsStore.setState({
      isHydrated: true,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true, themeMode: 'system' },
      keywordScores: [],
      negativeAffinities: {},
      defaultArticles: [],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
    });

    render(<ZNewsApp />);

    // 1. Mobile search container starts collapsed on narrow viewports and toggles open cleanly
    const searchContainer = screen.getByTestId('header-search-container');
    expect(searchContainer.className).toContain('hidden');
    fireEvent.click(screen.getByRole('button', { name: '검색 열기' }));
    expect(searchContainer.className).toContain('block');
    expect(screen.getByRole('button', { name: '검색 닫기' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: '검색 닫기' }));
    expect(searchContainer.className).toContain('hidden');

    // 2. Compact mobile sort/language pill opens the Filter bottom sheet and applies selection
    const filterTrigger = screen.getByRole('button', { name: /정렬 및 언어 필터/ });
    fireEvent.click(filterTrigger);

    const filterHeading = await screen.findByText('정렬 · 언어 필터');
    const filterDialog = filterHeading.closest('dialog')!;
    expect(filterDialog).toHaveAttribute('open');
    // Guard against Android WebView top-layer dialog collapse (must stay full-viewport without top-auto/dvh/opacity keyframes)
    expect(filterDialog.className).toContain('fixed top-0 right-0 bottom-0 left-0');
    expect(filterDialog.className).toContain('h-full');
    expect(filterDialog.className).not.toContain('top-auto');
    expect(filterDialog.className).not.toContain('dvh');
    expect(filterDialog.className).not.toContain('znews-sheet');

    // Tapping the transparent backdrop wrapper dismisses the bottom sheet
    fireEvent.click(screen.getByTestId('filter-sheet-backdrop'));
    await waitFor(() => {
      expect(filterDialog).not.toHaveAttribute('open');
    });

    // Reopen and apply sort order selection
    fireEvent.click(filterTrigger);
    const reopenedFilterDialog = (await screen.findByText('정렬 · 언어 필터')).closest('dialog')!;
    fireEvent.click(within(reopenedFilterDialog).getByRole('button', { name: '최신순' }));
    await waitFor(() => {
      expect(useNewsStore.getState().selectedSortOrder).toBe('latest');
      expect(reopenedFilterDialog).not.toHaveAttribute('open');
    });

    // 3. Mobile More sheet exposes quick appearance mode switching directly from the main feed
    fireEvent.click(screen.getByRole('button', { name: '더보기 메뉴' }));
    const moreHeading = await screen.findByText('빠른 메뉴 · 외관 설정');
    const moreDialog = moreHeading.closest('dialog')!;
    expect(moreDialog).toHaveAttribute('open');
    expect(moreDialog.className).toContain('fixed top-0 right-0 bottom-0 left-0');
    expect(moreDialog.className).not.toContain('top-auto');
    expect(moreDialog.className).not.toContain('dvh');
    expect(moreDialog.className).not.toContain('znews-sheet');

    fireEvent.click(within(moreDialog).getByRole('button', { name: '다크' }));
    await waitFor(() => {
      expect(useNewsStore.getState().settings.themeMode).toBe('dark');
      expect(document.documentElement.dataset.themeMode).toBe('dark');
      expect(moreDialog).not.toHaveAttribute('open');
    });
  });

  it('auto-closes the mobile Interest bottom sheet immediately after picking a keyword filter and toggles card overflow menu', async () => {
    const nowMs = Date.now();
    const article = makeArticle({
      id: 'mobile-ux-1',
      title: '차세대 AI 반도체 아키텍처 브리핑',
      keywords: ['AI반도체'],
    });

    useNewsStore.setState({
      isHydrated: true,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [
        {
          keyword: 'ai반도체',
          displayLabel: 'AI반도체',
          score: 10.5,
          rawEventCount: 3,
          lastInteractedAt: nowMs,
        },
      ],
      negativeAffinities: {},
      defaultArticles: [article],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([article]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
    });

    render(<ZNewsApp />);

    // Open Interest bottom sheet and tap a keyword -> filter applies and sheet closes automatically
    fireEvent.click(screen.getByRole('button', { name: /관심사/i }));
    const drawerHeading = await screen.findByText('관심사 및 필터 설정');
    const sheetDialog = drawerHeading.closest('dialog')!;
    expect(sheetDialog).toHaveAttribute('open');

    const keywordFilterBtn = within(sheetDialog).getByText('AI반도체').closest('button')!;
    fireEvent.click(keywordFilterBtn);

    await waitFor(() => {
      expect(useNewsStore.getState().activeKeywordFilter).toBe('ai반도체');
      expect(sheetDialog).not.toHaveAttribute('open');
    });

    // Card mobile overflow trigger toggles aria-expanded cleanly
    const card = screen.getByText('차세대 AI 반도체 아키텍처 브리핑').closest('article')!;
    const moreBtn = within(card).getByRole('button', { name: '기사 더보기' });
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');
  });

  it('persists Offline Reader font size in localStorage and exposes an accessible reading progress bar', async () => {
    window.localStorage.removeItem('znews_reader_font_size');
    const article = makeArticle({
      id: 'reader-persist-1',
      title: '오프라인 리더 설정 테스트 기사',
      summary: '요약 텍스트',
      keywords: ['AI'],
    });

    useNewsStore.setState({
      isHydrated: true,
      events: [],
      readArticleIds: [],
      bookmarks: [],
      rules: [],
      exclusionRules: [],
      dismissedArticleIds: [],
      settings: { ...DEFAULT_USER_SETTINGS, onboardingCompleted: true },
      keywordScores: [],
      negativeAffinities: {},
      offlineArticlesById: {
        'reader-persist-1': {
          articleId: 'reader-persist-1',
          article,
          paragraphs: ['첫 번째 본문 문단입니다.', '두 번째 본문 문단입니다.'],
          savedAt: BASE_NOW,
          fallbackOnly: false,
        },
      },
      savingOfflineIds: [],
      isBatchSavingOffline: false,
      defaultArticles: [article],
      dynamicArticlesByKey: {},
      sourceStatuses: makeDefaultResponse([article]).sourceStatuses,
      isLoadingDefault: false,
      defaultError: null,
      activeDynamicQueries: [],
      selectedCategory: 'all',
      selectedLanguage: 'all',
      selectedSortOrder: 'recommended',
      activeKeywordFilter: null,
      searchQuery: '',
      showOnboardingOverride: false,
      authEnabled: false,
      isAuthenticated: true,
      authResolved: true,
    });

    render(<ZNewsApp />);

    const card = screen.getByText('오프라인 리더 설정 테스트 기사').closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: '리더' }));

    const progressBar = await screen.findByRole('progressbar', { name: '기사 읽기 진행률' });
    expect(progressBar).toHaveAttribute('aria-valuenow', '0');

    const readerDialog = progressBar.closest('dialog')!;
    const largeBtn = within(readerDialog).getByRole('button', { name: '크게' });
    fireEvent.click(largeBtn);
    expect(largeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('znews_reader_font_size')).toBe('lg');
  });
});
