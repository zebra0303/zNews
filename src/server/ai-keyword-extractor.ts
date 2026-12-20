import { extractKeywords } from '@/domain/keywords/extractor';
import {
  isKoreanNumericCounter,
  isKoreanOnomatopoeia,
  isKoreanPredicate,
  normalizeKeyword,
  stripHtmlAndDecode,
  stripKoreanSuffix,
  stripPublisherSuffix,
} from '@/domain/keywords/normalizer';
import { ENGLISH_STOPWORDS, KOREAN_STOPWORDS } from '@/domain/keywords/stopwords';
import { isPublicHttpUrl } from '@/server/og-enricher';
import type { SqliteNewsRepository } from '@/server/sqlite-repository';
import { TtlCache } from '@/server/ttl-cache';

export type KeywordExtractionSource = 'cache' | 'gemini' | 'heuristic';

export interface ExtractArticleKeywordsInput {
  articleId?: string;
  title: string;
  summary?: string;
  url?: string;
  language?: 'ko' | 'en';
  maxKeywords?: number;
}

export interface ExtractArticleKeywordsResult {
  keywords: string[];
  source: KeywordExtractionSource;
}

export interface AiKeywordExtractorOptions {
  apiKey?: string;
  model?: string;
  fetcher?: typeof fetch;
  repo?: Pick<SqliteNewsRepository, 'getCachedArticleKeywords' | 'setCachedArticleKeywords'>;
  fetchBodyTimeoutMs?: number;
  aiTimeoutMs?: number;
  skipMemoryCache?: boolean;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_MAX_KEYWORDS = 6;
const DEFAULT_FETCH_BODY_TIMEOUT_MS = 3000;
const DEFAULT_AI_TIMEOUT_MS = 6500;
const MAX_BODY_HTML_BYTES = 120 * 1024;
const MAX_EXCERPT_CHARS = 2200;
const MAX_REDIRECT_HOPS = 4;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SKIP_BODY_FETCH_HOSTS = ['news.google.com', 'news.ycombinator.com', 'arxiv.org'];
const MEMORY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const memoryCache = new TtlCache<string[]>(500);

function shouldFetchArticleBody(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl || !isPublicHttpUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (SKIP_BODY_FETCH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return false;
    }
    if (parsed.pathname.toLowerCase().endsWith('.pdf')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readBoundedHtml(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    const bytes = new TextEncoder().encode(text);
    const sliced = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
    return new TextDecoder('utf-8', { fatal: false }).decode(sliced);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let html = '';

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - totalBytes;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += slice.byteLength;
      html += decoder.decode(slice, { stream: true });
    }
    html += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }

  return html;
}

export function extractBodyExcerptFromHtml(html: string): string {
  const withoutNoise = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(
      /<(?:nav|header|footer|aside|svg|form)\b[^>]*>[\s\S]*?<\/(?:nav|header|footer|aside|svg|form)>/gi,
      ' '
    );

  const articleMatch = withoutNoise.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const scope = articleMatch ? articleMatch[1] : withoutNoise;

  const paragraphs: string[] = [];
  for (const match of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const cleaned = stripHtmlAndDecode(match[1]);
    if (cleaned.length >= 25) {
      paragraphs.push(cleaned);
    }
    if (paragraphs.join(' ').length >= MAX_EXCERPT_CHARS) {
      break;
    }
  }

  const combined = paragraphs.length > 0 ? paragraphs.join('\n') : stripHtmlAndDecode(scope);

  return combined.slice(0, MAX_EXCERPT_CHARS).trim();
}

async function fetchArticleBodyExcerpt(
  url: string,
  timeoutMs: number,
  fetcher: typeof fetch
): Promise<string> {
  if (!shouldFetchArticleBody(url)) return '';

  const signal = AbortSignal.timeout(timeoutMs);
  let currentUrl = url;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const res = await fetcher(currentUrl, {
        headers: {
          'User-Agent': 'zNews/1.0 (+https://znews.zlog.pe.kr)',
          Accept: 'text/html, application/xhtml+xml;q=0.9',
        },
        redirect: 'manual',
        signal,
        cache: 'no-store',
      });

      if (REDIRECT_STATUSES.has(res.status)) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECT_HOPS) return '';
        let nextUrl: string;
        try {
          nextUrl = new URL(location, currentUrl).toString();
        } catch {
          return '';
        }
        if (!isPublicHttpUrl(nextUrl)) return '';
        currentUrl = nextUrl;
        continue;
      }

      const effectiveUrl = res.url || currentUrl;
      if (!isPublicHttpUrl(effectiveUrl) || !res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return '';
      }

      const contentType = (res.headers.get('content-type') ?? '').trim().toLowerCase();
      if (
        !contentType.startsWith('text/html') &&
        !contentType.startsWith('application/xhtml+xml')
      ) {
        await res.body?.cancel().catch(() => undefined);
        return '';
      }

      const html = await readBoundedHtml(res, MAX_BODY_HTML_BYTES);
      return extractBodyExcerptFromHtml(html);
    }
  } catch {
    return '';
  }

  return '';
}

export function sanitizeAiKeywords(rawList: unknown, maxKeywords: number): string[] {
  if (!Array.isArray(rawList)) return [];

  const result: string[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const cleaned = item
      .trim()
      .replace(/^[\s#"'`•\-–—]+|[\s.,;:!?"'`]+$/g, '')
      .replace(/\s+/g, ' ');
    if (cleaned.length < 2 || cleaned.length > 36) continue;

    const norm = normalizeKeyword(cleaned);
    if (!norm || norm.length < 2 || seen.has(norm)) continue;
    if (/^\d+(?:\.\d+)*$/.test(norm)) continue;
    if (/^분의\s*\d+/.test(cleaned) || /^분의\d+/.test(norm)) continue;
    if (isKoreanNumericCounter(cleaned) || isKoreanNumericCounter(norm)) continue;
    if (isKoreanOnomatopoeia(cleaned) || isKoreanOnomatopoeia(norm)) continue;
    if (isKoreanPredicate(cleaned)) continue;
    const strippedNorm = normalizeKeyword(stripKoreanSuffix(cleaned));
    if (
      KOREAN_STOPWORDS.has(norm) ||
      KOREAN_STOPWORDS.has(strippedNorm) ||
      ENGLISH_STOPWORDS.has(norm)
    ) {
      continue;
    }

    seen.add(norm);
    result.push(cleaned);
    if (result.length >= maxKeywords) break;
  }

  return result;
}

function buildGeminiPrompt(input: {
  title: string;
  summary?: string;
  bodyExcerpt?: string;
  language?: 'ko' | 'en';
  maxKeywords: number;
}): string {
  const { cleanTitle } = stripPublisherSuffix(input.title);
  const parts = [`제목: ${cleanTitle}`];
  if (input.summary?.trim()) {
    parts.push(`요약: ${stripHtmlAndDecode(input.summary).slice(0, 500)}`);
  }
  if (input.bodyExcerpt?.trim()) {
    parts.push(`본문 발췌:\n${input.bodyExcerpt.slice(0, 1800)}`);
  }

  return [
    '당신은 테크·과학·수학 뉴스의 개인화 검색 키워드 추출기입니다.',
    `아래 기사에서 관련 최신 뉴스를 검색하기에 가장 정확한 핵심 키워드 3~${input.maxKeywords}개를 JSON 배열로 추출하세요.`,
    '',
    '규칙:',
    '1. 고유명사(기업, 연구기관, 인물), 제품/모델/칩 이름, 핵심 기술·과학·수학 용어를 우선 추출하세요.',
    '   좋은 예: "엔비디아", "트레이니엄", "구글 TPU", "자체 AI칩", "AI 칩 수출 규제", "AI 에이전트", "GPT-5", "Riemann Hypothesis"',
    '2. 숫자+단위/분수/배수("3분", "분의 1", "10배", "50억", "1위"), 동사/형용사/감탄 표현("가격이라니", "시작됐다", "기록한", "커졌다"), 언론사명, 일반 보도어("시장", "가격", "경쟁", "전쟁", "속보")는 절대 포함하지 마세요.',
    '3. 기사의 주 언어(한국어 기사면 자연스러운 한국어/혼용 기술명, 영어 기사면 영어)로 간결한 검색어를 반환하세요.',
    '',
    parts.join('\n\n'),
  ].join('\n');
}

async function callGeminiKeywords(
  prompt: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  maxKeywords: number,
  fetcher: typeof fetch
): Promise<string[]> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 256,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            keywords: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
          },
          required: ['keywords'],
        },
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });

  if (!response.ok) {
    return [];
  }

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return [];

  try {
    const parsed = JSON.parse(text) as { keywords?: unknown } | unknown[];
    const list = Array.isArray(parsed) ? parsed : parsed?.keywords;
    return sanitizeAiKeywords(list, maxKeywords);
  } catch {
    return [];
  }
}

/**
 * Extracts high-relevance keywords for an article on view.
 * - Uses SQLite/memory cache so each article is analyzed at most once across devices.
 * - Calls Gemini API (when GEMINI_API_KEY is configured) with article title + body excerpt.
 * - Seamlessly falls back to the upgraded deterministic rule-based extractor when no key is set or Gemini fails.
 */
export async function extractArticleKeywordsWithAI(
  input: ExtractArticleKeywordsInput,
  options: AiKeywordExtractorOptions = {}
): Promise<ExtractArticleKeywordsResult> {
  const maxKeywords = Math.max(1, Math.min(8, input.maxKeywords ?? DEFAULT_MAX_KEYWORDS));
  const cacheKey = input.articleId?.trim() || input.url?.trim() || input.title.trim();

  if (!options.skipMemoryCache && cacheKey) {
    const memHit = memoryCache.get(cacheKey);
    if (memHit && memHit.length > 0) {
      return { keywords: memHit.slice(0, maxKeywords), source: 'cache' };
    }
  }

  if (input.articleId && options.repo) {
    const dbHit = options.repo.getCachedArticleKeywords(input.articleId);
    if (dbHit && dbHit.length > 0) {
      if (!options.skipMemoryCache && cacheKey) {
        memoryCache.set(cacheKey, dbHit, MEMORY_CACHE_TTL_MS);
      }
      return { keywords: dbHit.slice(0, maxKeywords), source: 'cache' };
    }
  }

  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const model = (options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim();
  const fetcher = options.fetcher ?? globalThis.fetch;

  let bodyExcerpt = '';
  if (apiKey && input.url) {
    bodyExcerpt = await fetchArticleBodyExcerpt(
      input.url,
      options.fetchBodyTimeoutMs ?? DEFAULT_FETCH_BODY_TIMEOUT_MS,
      fetcher
    );
  }

  if (apiKey) {
    try {
      const prompt = buildGeminiPrompt({
        title: input.title,
        summary: input.summary,
        bodyExcerpt,
        language: input.language,
        maxKeywords,
      });
      const aiKeywords = await callGeminiKeywords(
        prompt,
        apiKey,
        model,
        options.aiTimeoutMs ?? DEFAULT_AI_TIMEOUT_MS,
        maxKeywords,
        fetcher
      );
      if (aiKeywords.length > 0) {
        if (!options.skipMemoryCache && cacheKey) {
          memoryCache.set(cacheKey, aiKeywords, MEMORY_CACHE_TTL_MS);
        }
        if (input.articleId && options.repo) {
          options.repo.setCachedArticleKeywords(input.articleId, aiKeywords, 'gemini');
        }
        return { keywords: aiKeywords, source: 'gemini' };
      }
    } catch {
      // Fall through to deterministic heuristic extractor
    }
  }

  const fallbackKeywords = extractKeywords({
    title: input.title,
    summary: bodyExcerpt || input.summary,
    maxKeywords,
  });

  if (!options.skipMemoryCache && cacheKey && fallbackKeywords.length > 0) {
    memoryCache.set(cacheKey, fallbackKeywords, MEMORY_CACHE_TTL_MS);
  }

  return { keywords: fallbackKeywords, source: 'heuristic' };
}
