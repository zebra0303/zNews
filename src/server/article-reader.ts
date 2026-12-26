import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import { isDuplicateOrLowValueSummary } from '@/server/article-summary';
import { parseOpenGraphMeta } from '@/server/og-enricher';
import { fetchSafeHtml, isEligiblePublicHtmlUrl } from '@/server/safe-html-fetch';
import type { CachedArticleReader, SqliteNewsRepository } from '@/server/sqlite-repository';
import { TtlCache } from '@/server/ttl-cache';

const READER_MAX_HTML_BYTES = 512 * 1024;
const READER_TIMEOUT_MS = 6500;
const READER_MAX_PARAGRAPHS = 60;
const READER_MAX_TOTAL_CHARS = 20_000;
const READER_MIN_PARAGRAPH_LEN = 18;
const READER_MEMORY_TTL_MS = 30 * 60 * 1000;
const READER_EMPTY_TTL_MS = 10 * 60 * 1000;
const SQLITE_READER_OK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SQLITE_READER_EMPTY_TTL_MS = 6 * 60 * 60 * 1000;

const READER_USER_AGENT = 'Mozilla/5.0 (compatible; zNews/1.0; +https://znews.zlog.pe.kr)';
const READER_EXCLUDED_HOSTS = ['news.google.com'] as const;

const LD_JSON_RE =
  /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

const BOILERPLATE_RE =
  /(?:무단\s*전재|재배포\s*금지|저작권\s*법|copyright\s*©|all\s+rights\s+reserved|기사\s*제보|독자\s*투고|구독\s*신청|로그인\s*후\s*이용|관련\s*기사\s*더보기|많이\s*본\s*뉴스|이\s*기사를\s*공유|카카오톡\s*제보|네이버\s*구독|프리미엄\s*콘텐츠|댓글을\s*남겨|skip\s+to\s+main\s+content|sign\s+up\s+for\s+our\s+newsletter)/i;

const BODY_CONTAINER_PATTERNS: readonly RegExp[] = [
  /<article\b[^>]*>([\s\S]*?)<\/article>/gi,
  /<(?:div|section)\b[^>]*(?:itemprop\s*=\s*["']articleBody["']|id\s*=\s*["'](?:dic_area|articeBody|articleBodyContents|article-view-content-div|articleBody|newsct_article|harmonyContainer)["'])[^>]*>([\s\S]*?)<\/(?:div|section)>/gi,
  /<(?:div|section)\b[^>]*class\s*=\s*["'][^"']*(?:article[_-]?body|article[_-]?content|news[_-]?view|story[_-]?news|article[_-]?txt|post[_-]?content|entry[_-]?content)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|section)>/gi,
  /<main\b[^>]*>([\s\S]*?)<\/main>/gi,
];

export interface ExtractedReaderContent {
  paragraphs: string[];
  byline?: string;
  imageUrl?: string;
  fallbackOnly: boolean;
}

export interface ReaderArticleInput {
  id: string;
  url: string;
  title: string;
  summary?: string;
  imageUrl?: string;
}

export type ArticleReaderRepo = Pick<
  SqliteNewsRepository,
  'getCachedArticleReader' | 'setCachedArticleReader'
>;

const readerMemoryCache = new TtlCache<ExtractedReaderContent>(200);

function cleanParagraphText(raw: string, articleTitle?: string): string | null {
  const cleaned = stripHtmlAndDecode(raw)
    .replace(/^\s*(?:\[[가-힣A-Za-z0-9\s=·]+\]\s*){1,2}/, '')
    .trim();

  if (cleaned.length < READER_MIN_PARAGRAPH_LEN) return null;
  if (BOILERPLATE_RE.test(cleaned)) return null;
  if (articleTitle && isDuplicateOrLowValueSummary(cleaned, articleTitle)) return null;
  // Drop lines that are almost purely punctuation/links/emails
  if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(cleaned)) return null;
  return cleaned;
}

function finalizeParagraphs(rawParagraphs: string[], articleTitle?: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;

  for (const raw of rawParagraphs) {
    const cleaned = cleanParagraphText(raw, articleTitle);
    if (!cleaned) continue;
    const dedupKey = cleaned.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (totalChars + cleaned.length > READER_MAX_TOTAL_CHARS) {
      break;
    }
    out.push(cleaned);
    totalChars += cleaned.length;
    if (out.length >= READER_MAX_PARAGRAPHS) break;
  }

  return out;
}

function extractJsonLdArticle(html: string): { paragraphs: string[]; byline?: string } {
  const paragraphs: string[] = [];
  let byline: string | undefined;

  const extractAuthor = (author: unknown): string | undefined => {
    if (typeof author === 'string' && author.trim()) return author.trim();
    if (Array.isArray(author)) {
      for (const item of author) {
        const found = extractAuthor(item);
        if (found) return found;
      }
      return undefined;
    }
    if (author && typeof author === 'object') {
      const name = (author as Record<string, unknown>).name;
      if (typeof name === 'string' && name.trim()) return name.trim();
    }
    return undefined;
  };

  const visit = (node: unknown): void => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== 'object') return;
    const rec = node as Record<string, unknown>;

    if (!byline && 'author' in rec) {
      byline = extractAuthor(rec.author);
    }

    if (typeof rec.articleBody === 'string' && rec.articleBody.trim().length >= 120) {
      const split = rec.articleBody
        .split(/\n{2,}|\r\n\r\n|(?<=[.!?다])\s{2,}/)
        .map((part) => part.trim())
        .filter(Boolean);
      if (split.length > 0) {
        paragraphs.push(...split);
      } else {
        paragraphs.push(rec.articleBody.trim());
      }
    }

    if (Array.isArray(rec['@graph'])) {
      visit(rec['@graph']);
    }
  };

  for (const match of html.matchAll(LD_JSON_RE)) {
    const rawJson = match[1]?.trim();
    if (!rawJson || rawJson.length > 64_000) continue;
    try {
      visit(JSON.parse(rawJson));
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  }

  return { paragraphs, byline };
}

function stripNonContentHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, ' ')
    .replace(
      /<(?:nav|header|footer|aside|form|button)\b[^>]*>[\s\S]*?<\/(?:nav|header|footer|aside|form|button)>/gi,
      ' '
    );
}

function extractParagraphsFromChunk(chunk: string, articleTitle?: string): string[] {
  const blockTexts: string[] = [];

  for (const match of chunk.matchAll(
    /<(?:p|blockquote|h2|h3)\b[^>]*>([\s\S]*?)<\/(?:p|blockquote|h2|h3)>/gi
  )) {
    if (match[1]) {
      blockTexts.push(match[1]);
    }
  }

  let paragraphs = finalizeParagraphs(blockTexts, articleTitle);

  // Fallback for Korean news templates that use <br><br> or plain text inside article containers
  if (paragraphs.length < 2) {
    const brSplit = chunk
      .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, '\n\n')
      .replace(/<\/(?:div|p|li|h[1-6])>/gi, '\n\n')
      .split(/\n{2,}/);
    const brParagraphs = finalizeParagraphs(brSplit, articleTitle);
    if (brParagraphs.length > paragraphs.length) {
      paragraphs = brParagraphs;
    }
  }

  return paragraphs;
}

/**
 * Extracts clean, XSS-safe plain-text paragraphs from an external article HTML page.
 */
export function extractArticleReaderContent(
  html: string,
  baseUrl: string,
  articleTitle?: string
): ExtractedReaderContent {
  const ogMeta = parseOpenGraphMeta(html, baseUrl, { title: articleTitle });
  const ldResult = extractJsonLdArticle(html);
  const ldParagraphs = finalizeParagraphs(ldResult.paragraphs, articleTitle);

  const cleanedHtml = stripNonContentHtml(html);
  let bestDomParagraphs: string[] = [];
  let bestDomScore = 0;

  for (const pattern of BODY_CONTAINER_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of cleanedHtml.matchAll(pattern)) {
      const candidateHtml = match[1] ?? match[0];
      const paragraphs = extractParagraphsFromChunk(candidateHtml, articleTitle);
      const score = paragraphs.reduce((sum, p) => sum + p.length, 0);
      if (score > bestDomScore) {
        bestDomScore = score;
        bestDomParagraphs = paragraphs;
      }
    }
    if (bestDomScore >= 500) break;
  }

  if (bestDomScore < 200) {
    const bodyMatch = cleanedHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const fullParagraphs = extractParagraphsFromChunk(bodyMatch?.[1] ?? cleanedHtml, articleTitle);
    const fullScore = fullParagraphs.reduce((sum, p) => sum + p.length, 0);
    if (fullScore > bestDomScore) {
      bestDomScore = fullScore;
      bestDomParagraphs = fullParagraphs;
    }
  }

  const ldScore = ldParagraphs.reduce((sum, p) => sum + p.length, 0);
  const chosen = bestDomScore >= ldScore ? bestDomParagraphs : ldParagraphs;

  if (chosen.length === 0) {
    const fallback = ogMeta.description ? [ogMeta.description] : [];
    return {
      paragraphs: fallback,
      ...(ldResult.byline ? { byline: ldResult.byline } : {}),
      ...(ogMeta.imageUrl ? { imageUrl: ogMeta.imageUrl } : {}),
      fallbackOnly: true,
    };
  }

  return {
    paragraphs: chosen,
    ...(ldResult.byline ? { byline: ldResult.byline } : {}),
    ...(ogMeta.imageUrl ? { imageUrl: ogMeta.imageUrl } : {}),
    fallbackOnly: false,
  };
}

function buildFallbackFromInput(input: ReaderArticleInput): ExtractedReaderContent {
  const summary = input.summary?.trim();
  return {
    paragraphs: summary ? [summary] : [],
    ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
    fallbackOnly: true,
  };
}

function isFreshSqliteReader(entry: CachedArticleReader, nowMs: number): boolean {
  const ttl = entry.status === 'ok' ? SQLITE_READER_OK_TTL_MS : SQLITE_READER_EMPTY_TTL_MS;
  return nowMs - entry.updatedAt < ttl;
}

/**
 * Fetches and caches clean readable paragraphs for a public article URL,
 * falling back cleanly to summary text if the publisher blocks automated fetches.
 */
export async function fetchArticleReaderContent(
  input: ReaderArticleInput,
  options: { repo?: ArticleReaderRepo; fetcher?: typeof fetch; nowMs?: number } = {}
): Promise<ExtractedReaderContent> {
  const nowMs = options.nowMs ?? Date.now();

  if (options.repo) {
    try {
      const cachedDb = options.repo.getCachedArticleReader(input.id);
      if (cachedDb && isFreshSqliteReader(cachedDb, nowMs)) {
        if (cachedDb.status === 'ok' && cachedDb.paragraphs.length > 0) {
          return {
            paragraphs: cachedDb.paragraphs,
            ...(cachedDb.byline ? { byline: cachedDb.byline } : {}),
            ...(cachedDb.imageUrl || input.imageUrl
              ? { imageUrl: cachedDb.imageUrl ?? input.imageUrl }
              : {}),
            fallbackOnly: false,
          };
        }
        return buildFallbackFromInput(input);
      }
    } catch {
      // Ignore transient SQLite read error.
    }
  }

  const memCached = readerMemoryCache.get(input.url);
  if (memCached) {
    return memCached.fallbackOnly && memCached.paragraphs.length === 0
      ? buildFallbackFromInput(input)
      : memCached;
  }

  if (!isEligiblePublicHtmlUrl(input.url, READER_EXCLUDED_HOSTS)) {
    return buildFallbackFromInput(input);
  }

  const fetched = await fetchSafeHtml({
    url: input.url,
    maxBytes: READER_MAX_HTML_BYTES,
    timeoutMs: READER_TIMEOUT_MS,
    stopAtHeadEnd: false,
    userAgent: READER_USER_AGENT,
    fetcher: options.fetcher,
  });

  if (!fetched) {
    const fallback = buildFallbackFromInput(input);
    readerMemoryCache.set(input.url, fallback, READER_EMPTY_TTL_MS);
    if (options.repo) {
      try {
        options.repo.setCachedArticleReader(input.id, { paragraphs: [], status: 'empty' }, nowMs);
      } catch {
        // Non-fatal cache write error.
      }
    }
    return fallback;
  }

  const extracted = extractArticleReaderContent(fetched.html, fetched.effectiveUrl, input.title);
  const result: ExtractedReaderContent =
    extracted.paragraphs.length > 0
      ? {
          ...extracted,
          ...(extracted.imageUrl || input.imageUrl
            ? { imageUrl: extracted.imageUrl ?? input.imageUrl }
            : {}),
        }
      : buildFallbackFromInput(input);

  readerMemoryCache.set(
    input.url,
    result,
    result.fallbackOnly ? READER_EMPTY_TTL_MS : READER_MEMORY_TTL_MS
  );

  if (options.repo) {
    try {
      options.repo.setCachedArticleReader(
        input.id,
        {
          paragraphs: result.fallbackOnly ? [] : result.paragraphs,
          imageUrl: result.imageUrl,
          byline: result.byline,
          status: result.fallbackOnly ? 'empty' : 'ok',
        },
        nowMs
      );
    } catch {
      // Non-fatal cache write error.
    }
  }

  return result;
}
