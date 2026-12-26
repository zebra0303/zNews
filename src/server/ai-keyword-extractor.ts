import { extractKeywords } from '@/domain/keywords/extractor';
import {
  isNoiseKoreanToken,
  normalizeKeyword,
  stripHtmlAndDecode,
  stripKoreanSuffix,
  stripPublisherSuffix,
} from '@/domain/keywords/normalizer';
import { ENGLISH_STOPWORDS, KOREAN_STOPWORDS } from '@/domain/keywords/stopwords';
import type { Article } from '@/domain/types';
import { fetchSafeHtml, isEligiblePublicHtmlUrl } from '@/server/safe-html-fetch';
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
const SKIP_BODY_FETCH_HOSTS = ['news.google.com', 'news.ycombinator.com', 'arxiv.org'];
const MEMORY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const memoryCache = new TtlCache<string[]>(500);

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
  if (!isEligiblePublicHtmlUrl(url, SKIP_BODY_FETCH_HOSTS)) return '';

  const fetched = await fetchSafeHtml({
    url,
    maxBytes: MAX_BODY_HTML_BYTES,
    timeoutMs,
    fetcher,
  });

  return fetched ? extractBodyExcerptFromHtml(fetched.html) : '';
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
    if (isNoiseKoreanToken(cleaned) || isNoiseKoreanToken(norm)) continue;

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
    '당신은 전 분야(경제·정치·사회·국제·문화·스포츠·테크·과학·수학) 뉴스의 개인화 검색 키워드 추출기입니다.',
    `아래 기사에서 관련 최신 뉴스를 검색하기에 가장 정확한 핵심 키워드 3~${input.maxKeywords}개를 JSON 배열로 추출하세요.`,
    '',
    '규칙:',
    '1. 고유명사(인물, 기업, 기관, 지역/국가, 사건명), 제품/정책/모델명, 핵심 주제를 우선 추출하세요.',
    '   좋은 예: "엔비디아", "구글 TPU", "기준금리", "손흥민", "기후변화", "AI 에이전트", "GPT-5"',
    '2. 숫자+단위/분수/배수("3분", "분의 1", "10배", "50억", "1위"), 의태어/동사/형용사/감탄 표현("엉금엉금", "기어가서", "가격이라니", "시작됐다", "기록한"), 언론사명, 일반 보도어("시장", "가격", "경쟁", "전쟁", "속보")는 절대 포함하지 마세요.',
    '3. 기사의 주 언어(한국어 기사면 자연스러운 한국어/혼용 기술명, 영어 기사면 영어)로 간결한 검색어를 반환하세요.',
    '4. 인명은 기사 문맥상 성씨를 확인할 수 있으면 반드시 성을 포함한 전체 이름(예: "주애" 대신 "김주애", "김정" 대신 "김정은")으로 반환하고, 고유명사·지명·제품명 끝 글자가 잘리지 않도록 원형을 유지하세요.',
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

/**
 * Overlays cached AI-refined keywords from SQLite onto a batch of feed articles
 * so refined keywords persist across reloads and devices in a single O(1) batch query.
 */
export function applyCachedKeywordsToArticles(
  articles: Article[],
  repo: Pick<SqliteNewsRepository, 'getCachedArticleKeywordsBatch'>
): Article[] {
  if (articles.length === 0) return articles;
  try {
    const cachedMap = repo.getCachedArticleKeywordsBatch(articles.map((a) => a.id));
    if (cachedMap.size === 0) return articles;
    return articles.map((article) => {
      const cached = cachedMap.get(article.id);
      return cached ? { ...article, keywords: cached } : article;
    });
  } catch {
    return articles;
  }
}
