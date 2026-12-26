import { extractKeywords } from '@/domain/keywords/extractor';
import { normalizeKeyword, stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import { isKeywordExpression } from '@/domain/keywords/query-expression';
import type { Article } from '@/domain/types';
import { createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { isDuplicateOrLowValueSummary } from '@/server/article-summary';
import { TtlCache } from '@/server/ttl-cache';
import { safeIsoDate, truncateText } from '@/server/xml-parser';

const NAVER_NEWS_SEARCH_ENDPOINT = 'https://openapi.naver.com/v1/search/news.json';
const NAVER_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const NAVER_SEARCH_TIMEOUT_MS = 6000;
const NAVER_SUMMARY_MAX_LEN = 280;

const naverSearchCache = new TtlCache<Article[]>(200);

const KOREAN_PUBLISHER_BY_DOMAIN: ReadonlyArray<[string, string]> = [
  ['yna.co.kr', '연합뉴스'],
  ['yonhapnewstv.co.kr', '연합뉴스TV'],
  ['hankyung.com', '한국경제'],
  ['mk.co.kr', '매일경제'],
  ['etnews.com', '전자신문'],
  ['zdnet.co.kr', '지디넷코리아'],
  ['hani.co.kr', '한겨레'],
  ['khan.co.kr', '경향신문'],
  ['chosun.com', '조선일보'],
  ['biz.chosun.com', '조선비즈'],
  ['it.chosun.com', 'IT조선'],
  ['joongang.co.kr', '중앙일보'],
  ['donga.com', '동아일보'],
  ['sedaily.com', '서울경제'],
  ['mt.co.kr', '머니투데이'],
  ['edaily.co.kr', '이데일리'],
  ['fnnews.com', '파이낸셜뉴스'],
  ['heraldcorp.com', '헤럴드경제'],
  ['asiae.co.kr', '아시아경제'],
  ['news1.kr', '뉴스1'],
  ['newsis.com', '뉴시스'],
  ['sbs.co.kr', 'SBS 뉴스'],
  ['kbs.co.kr', 'KBS 뉴스'],
  ['imbc.com', 'MBC 뉴스'],
  ['ytn.co.kr', 'YTN'],
  ['jtbc.co.kr', 'JTBC'],
  ['dt.co.kr', '디지털타임스'],
  ['inews24.com', '아이뉴스24'],
  ['bloter.net', '블로터'],
  ['aitimes.com', 'AI타임스'],
  ['aitimes.kr', '인공지능신문'],
  ['thelec.kr', '디일렉'],
  ['ddaily.co.kr', '디지털데일리'],
  ['boannews.com', '보안뉴스'],
  ['seoul.co.kr', '서울신문'],
  ['kmib.co.kr', '국민일보'],
  ['segye.com', '세계일보'],
  ['munhwa.com', '문화일보'],
  ['hankookilbo.com', '한국일보'],
  ['hellodd.com', '헬로디디'],
  ['sciencetimes.co.kr', '사이언스타임즈'],
  ['dongascience.com', '동아사이언스'],
  ['wowtv.co.kr', '한국경제TV'],
  ['joongangenews.com', '중앙이코노미뉴스'],
  ['ikbc.co.kr', 'kbc광주방송'],
  ['ysmbc.co.kr', '여수MBC'],
  ['mbn.co.kr', 'MBN'],
  ['tvchosun.com', 'TV조선'],
  ['ichannela.com', '채널A'],
  ['etoday.co.kr', '이투데이'],
  ['newspim.com', '뉴스핌'],
  ['bizwatch.co.kr', '비즈워치'],
  ['ajunews.com', '아주경제'],
  ['metroseoul.co.kr', '메트로신문'],
  ['nocutnews.co.kr', '노컷뉴스'],
  ['ohmynews.com', '오마이뉴스'],
  ['pressian.com', '프레시안'],
  ['sisain.co.kr', '시사IN'],
  ['techm.kr', '테크M'],
  ['byline.network', '바이라인네트워크'],
  ['yozm.wishket.com', '요즘IT'],
  ['outstanding.kr', '아웃스탠딩'],
  ['platum.kr', '플래텀'],
  ['venturesquare.net', '벤처스퀘어'],
];

export interface NaverNewsCredentials {
  clientId?: string;
  clientSecret?: string;
}

export interface NaverNewsRawItem {
  title?: string;
  originallink?: string;
  link?: string;
  description?: string;
  pubDate?: string;
}

export interface NaverNewsSearchPayload {
  items?: NaverNewsRawItem[];
}

function resolveNaverCredentials(creds?: NaverNewsCredentials): {
  clientId: string;
  clientSecret: string;
} {
  return {
    clientId: (creds?.clientId ?? process.env.NAVER_CLIENT_ID ?? '').trim(),
    clientSecret: (creds?.clientSecret ?? process.env.NAVER_CLIENT_SECRET ?? '').trim(),
  };
}

/**
 * Returns true when NAVER_CLIENT_ID and NAVER_CLIENT_SECRET are configured.
 */
export function isNaverNewsConfigured(creds?: NaverNewsCredentials): boolean {
  const { clientId, clientSecret } = resolveNaverCredentials(creds);
  return clientId.length > 0 && clientSecret.length > 0;
}

/**
 * Infers a readable publisher label from a Korean news article URL.
 */
export function inferKoreanPublisherLabel(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(?:www|m|news|n\.news)\./, '');
    for (const [domain, label] of KOREAN_PUBLISHER_BY_DOMAIN) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return label;
      }
    }
    return host || '네이버 뉴스';
  } catch {
    return '네이버 뉴스';
  }
}

/**
 * Parses a Naver News Search Open API JSON response into normalized personalized Articles.
 */
export function parseNaverNewsJson(
  payload: NaverNewsSearchPayload,
  options: { originKeyword: string; limit?: number }
): Article[] {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const limit = options.limit ?? 10;
  const originTrimmed = options.originKeyword.trim();
  const articles: Article[] = [];

  for (const item of items) {
    if (articles.length >= limit) break;
    if (!item || typeof item !== 'object') continue;

    // Prefer direct publisher URL (originallink) so OpenGraph thumbnails & body excerpts can be fetched.
    const safeUrl = sanitizeHttpUrl(item.originallink ?? '') ?? sanitizeHttpUrl(item.link ?? '');
    if (!safeUrl) continue;

    const title = stripHtmlAndDecode(item.title ?? '');
    if (!title) continue;

    const sourceLabel = inferKoreanPublisherLabel(safeUrl);
    const rawDesc = stripHtmlAndDecode(item.description ?? '');
    const duplicated = isDuplicateOrLowValueSummary(rawDesc, title, undefined, sourceLabel);
    const summary = duplicated ? '' : truncateText(rawDesc, NAVER_SUMMARY_MAX_LEN);

    const extracted = extractKeywords({
      title,
      summary: summary || undefined,
      maxKeywords: 6,
    });

    let keywords = extracted;
    if (originTrimmed && !isKeywordExpression(originTrimmed)) {
      const originNorm = normalizeKeyword(originTrimmed);
      const hasOrigin = extracted.some((kw) => normalizeKeyword(kw) === originNorm);
      if (!hasOrigin) {
        keywords = [originTrimmed, ...extracted].slice(0, 6);
      }
    }

    articles.push({
      id: createArticleId(safeUrl),
      title,
      summary,
      url: safeUrl,
      source: 'naver-news',
      sourceLabel,
      category: 'personalized',
      language: 'ko',
      publishedAt: safeIsoDate(item.pubDate),
      keywords,
      ...(originTrimmed ? { originKeyword: originTrimmed } : {}),
    });
  }

  return articles;
}

export interface FetchNaverNewsSearchOptions {
  originKeyword?: string;
  display?: number;
  limit?: number;
}

/**
 * Searches Korean news via Naver News Open API (requires NAVER_CLIENT_ID & NAVER_CLIENT_SECRET).
 */
export async function fetchNaverNewsSearch(
  query: string,
  bypassCache = false,
  creds?: NaverNewsCredentials,
  options?: FetchNaverNewsSearchOptions
): Promise<Article[]> {
  const { clientId, clientSecret } = resolveNaverCredentials(creds);
  if (!clientId || !clientSecret) {
    throw new Error('Naver News API credentials are not configured');
  }

  const trimmed = query.trim();
  const originKeyword = options?.originKeyword?.trim() || trimmed;
  const display = Math.min(100, Math.max(1, options?.display ?? 12));
  const limit = Math.min(display, Math.max(1, options?.limit ?? 10));
  const cacheKey = `naver:search:${trimmed.toLowerCase()}:${originKeyword.toLowerCase()}:${display}:${limit}`;
  if (!bypassCache) {
    const cached = naverSearchCache.get(cacheKey);
    if (cached) return cached;
  }

  const params = new URLSearchParams({
    query: trimmed,
    display: String(display),
    sort: 'date',
  });

  const res = await fetch(`${NAVER_NEWS_SEARCH_ENDPOINT}?${params.toString()}`, {
    headers: {
      'X-Naver-Client-Id': clientId,
      'X-Naver-Client-Secret': clientSecret,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(NAVER_SEARCH_TIMEOUT_MS),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Naver News search failed with HTTP ${res.status}`);
  }

  const payload = (await res.json()) as NaverNewsSearchPayload;
  const articles = parseNaverNewsJson(payload, { originKeyword, limit });
  naverSearchCache.set(cacheKey, articles, NAVER_SEARCH_CACHE_TTL_MS);
  return articles;
}
