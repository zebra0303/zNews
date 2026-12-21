import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import { truncateText } from '@/server/xml-parser';

const MIN_LEAD_PARAGRAPH_CHARS = 30;
const DEFAULT_LEAD_MAX_CHARS = 240;

const BOILERPLATE_PARAGRAPH_RE =
  /^(?:copyright|©|all rights reserved|subscribe|sign up|log in|login|cookie|we use cookies|this site uses cookies|advertisement|sponsored|share this|follow us|read more|무단\s*전재|저작권자|구독|로그인|회원가입|기사\s*제보|관련\s*기사)/i;

const QUANTA_TRAILER_RE = /\s*The post\b[\s\S]*?\bfirst appeared on\s+Quanta Magazine\.?\s*$/i;

const HN_STATS_ONLY_RE = /^Hacker News · \d+ points · \d+ comments$/;
const HN_DEFAULT_SUMMARY = 'Hacker News top story';

export function normalizeComparableText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
}

/**
 * Strips WordPress boilerplate appended to Quanta Magazine RSS descriptions.
 */
export function cleanQuantaBoilerplate(text: string): string {
  return text.replace(QUANTA_TRAILER_RE, '').trim();
}

/**
 * Returns true if a summary is empty, essentially duplicates the title/publisher,
 * or contains no meaningful information beyond the headline.
 */
export function isDuplicateOrLowValueSummary(
  summary: string | undefined,
  title: string,
  publisher?: string,
  sourceLabel?: string
): boolean {
  if (!summary) return true;
  const trimmed = summary.trim();
  if (!trimmed) return true;

  const summaryNorm = normalizeComparableText(trimmed);
  const titleNorm = normalizeComparableText(title);
  if (!summaryNorm) return true;
  if (titleNorm && summaryNorm === titleNorm) return true;

  // Check if summary is just a truncated prefix of the title or vice versa with only publisher suffix
  if (titleNorm.length >= 12 && summaryNorm.length >= 12) {
    if (titleNorm.startsWith(summaryNorm) || summaryNorm.startsWith(titleNorm)) {
      const extraLen = Math.abs(summaryNorm.length - titleNorm.length);
      const publisherLen =
        normalizeComparableText(publisher ?? '').length +
        normalizeComparableText(sourceLabel ?? '').length;
      if (extraLen <= Math.max(8, publisherLen + 4)) {
        return true;
      }
    }
  }

  let strippedTitle = trimmed;
  if (title.trim().length > 0 && strippedTitle.includes(title.trim())) {
    strippedTitle = strippedTitle.split(title.trim()).join(' ');
    for (const part of [publisher, sourceLabel]) {
      if (part && part.trim().length > 0) {
        strippedTitle = strippedTitle.split(part.trim()).join(' ');
      }
    }
    if (normalizeComparableText(strippedTitle).length < 8) {
      return true;
    }
  }

  let strippedPublisherOnly = trimmed;
  for (const part of [publisher, sourceLabel]) {
    if (part && part.trim().length > 0) {
      strippedPublisherOnly = strippedPublisherOnly.split(part.trim()).join(' ');
    }
  }
  return normalizeComparableText(strippedPublisherOnly).length === 0;
}

/**
 * Returns true when an article's summary is missing or only a placeholder/stats line
 * that would benefit from OpenGraph or lead-paragraph enrichment.
 */
export function needsSummaryEnrichment(article: {
  title: string;
  summary: string;
  source?: string;
  sourceLabel?: string;
}): boolean {
  const trimmed = article.summary.trim();
  if (!trimmed) return true;
  if (article.source === 'hn') {
    if (trimmed === HN_DEFAULT_SUMMARY || HN_STATS_ONLY_RE.test(trimmed)) {
      return true;
    }
  }
  return isDuplicateOrLowValueSummary(trimmed, article.title, undefined, article.sourceLabel);
}

/**
 * Extracts a clean lead paragraph from an HTML document when OpenGraph/meta descriptions
 * are absent or simply duplicate the article headline.
 */
export function extractLeadParagraphFromHtml(
  html: string,
  title = '',
  maxChars = DEFAULT_LEAD_MAX_CHARS
): string | undefined {
  if (!html) return undefined;

  const withoutNoise = html
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(
      /<(?:nav|header|footer|aside|svg|form|figcaption)\b[^>]*>[\s\S]*?<\/(?:nav|header|footer|aside|svg|form|figcaption)>/gi,
      ' '
    );

  const articleMatch = withoutNoise.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = !articleMatch ? withoutNoise.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) : null;
  const scope = articleMatch?.[1] ?? mainMatch?.[1] ?? withoutNoise;

  for (const match of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const cleaned = stripHtmlAndDecode(match[1]);
    if (cleaned.length < MIN_LEAD_PARAGRAPH_CHARS) continue;
    if (BOILERPLATE_PARAGRAPH_RE.test(cleaned)) continue;
    if (title && isDuplicateOrLowValueSummary(cleaned, title)) continue;
    return truncateText(cleaned, maxChars);
  }

  return undefined;
}
