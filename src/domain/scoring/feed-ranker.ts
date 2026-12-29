import { normalizeKeyword } from '../keywords/normalizer';
import {
  isKeywordExpression,
  matchesPreparedExpression,
  type ParsedKeywordExpression,
  parseKeywordExpression,
  prepareArticleHaystack,
} from '../keywords/query-expression';
import type { Article, ArticleCategory, KeywordScore, RankedArticle } from '../types';
import { canonicalizeUrl } from '../url';
import { type ArticleExclusionContext, filterExcludedArticles } from './article-filter';

const MAX_MERGED_KEYWORDS = 8;
const MIN_DEDUP_TITLE_LENGTH = 8;
const MS_PER_HOUR = 3_600_000;
const FRESHNESS_HALF_LIFE_HOURS = 12;
const INVALID_DATE_FRESHNESS = 0.2;
const INTEREST_WEIGHT = 2.0;
const FRESHNESS_WEIGHT = 3.5;
const DYNAMIC_ORIGIN_BONUS = 0.4;
const TOP_MATCHED_KEYWORDS_LIMIT = 3;
const TOP_SLOTS_CAP = 10;
const MAX_PER_ORIGIN_IN_TOP_SLOTS = 4;

const COLD_START_CATEGORY_ORDER: readonly ArticleCategory[] = [
  'general',
  'economy',
  'world',
  'tech',
  'culture',
  'sports',
  'science',
  'math',
  'personalized',
];

function isWrapperNewsUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'news.google.com' || host.endsWith('.news.google.com');
  } catch {
    return false;
  }
}

function normalizeTitleForDedup(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
}

function mergeKeywords(existing: string[], incoming: string[]): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();

  for (const raw of [...existing, ...incoming]) {
    const trimmed = raw.trim();
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    merged.push(trimmed);
    if (merged.length >= MAX_MERGED_KEYWORDS) break;
  }

  return merged;
}

/**
 * Deduplicate articles by canonical URL and normalized alphanumeric/Hangul title
 * (when >= 8 chars), merging summary, keywords (capped at 8), and originKeyword.
 */
export function deduplicateArticles(articles: Article[]): Article[] {
  const deduped: Article[] = [];
  const urlToIndex = new Map<string, number>();
  const titleToIndex = new Map<string, number>();

  for (const article of articles) {
    const canonUrl = canonicalizeUrl(article.url);
    const normTitle = normalizeTitleForDedup(article.title);
    const hasDedupTitle = normTitle.length >= MIN_DEDUP_TITLE_LENGTH;

    const existingIndex =
      urlToIndex.get(canonUrl) ?? (hasDedupTitle ? titleToIndex.get(normTitle) : undefined);

    if (existingIndex !== undefined) {
      const existing = deduped[existingIndex];
      const existingIsWrapper = isWrapperNewsUrl(existing.url);
      const incomingIsDirect = !isWrapperNewsUrl(article.url);
      const preferIncomingBase = existingIsWrapper && incomingIsDirect;
      const base = preferIncomingBase ? article : existing;
      const other = preferIncomingBase ? existing : article;

      deduped[existingIndex] = {
        ...base,
        summary: other.summary.length > base.summary.length ? other.summary : base.summary,
        keywords: mergeKeywords(base.keywords, other.keywords),
        originKeyword: existing.originKeyword ?? article.originKeyword,
        imageUrl: base.imageUrl ?? other.imageUrl,
      };
      urlToIndex.set(canonUrl, existingIndex);
      if (hasDedupTitle) {
        titleToIndex.set(normTitle, existingIndex);
      }
      continue;
    }

    const nextIndex = deduped.length;
    deduped.push({
      ...article,
      keywords: mergeKeywords(article.keywords, []),
    });
    urlToIndex.set(canonUrl, nextIndex);
    if (hasDedupTitle) {
      titleToIndex.set(normTitle, nextIndex);
    }
  }

  return deduped;
}

function computeFreshnessScore(publishedAt: string, nowMs: number): number {
  const publishedMs = Date.parse(publishedAt);
  if (!Number.isFinite(publishedMs)) {
    return INVALID_DATE_FRESHNESS;
  }
  const ageHours = Math.max(0, (nowMs - publishedMs) / MS_PER_HOUR);
  return Math.pow(0.5, ageHours / FRESHNESS_HALF_LIFE_HOURS);
}

function collectNormalizedArticleKeywords(article: Article): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const raw of article.keywords) {
    const norm = normalizeKeyword(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    unique.push(norm);
  }
  if (article.originKeyword) {
    const normOrigin = normalizeKeyword(article.originKeyword);
    if (normOrigin && !seen.has(normOrigin)) {
      seen.add(normOrigin);
      unique.push(normOrigin);
    }
  }

  return unique;
}

interface PreparedScoreLookups {
  plainMap: Map<string, KeywordScore>;
  expressionEntries: Array<{ entry: KeywordScore; parsed: ParsedKeywordExpression }>;
}

function buildScoreLookups(keywordScores: KeywordScore[]): PreparedScoreLookups {
  const plainMap = new Map<string, KeywordScore>();
  const expressionMap = new Map<string, { entry: KeywordScore; parsed: ParsedKeywordExpression }>();

  for (const item of keywordScores) {
    if (item.status === 'muted') continue;
    const key = normalizeKeyword(item.keyword);
    if (!key) continue;

    const rawCandidate = item.displayLabel?.trim() || item.keyword;
    const parsed = parseKeywordExpression(rawCandidate);
    if (parsed.isExpression && parsed.valid) {
      const existing = expressionMap.get(key);
      if (!existing || item.score > existing.entry.score) {
        expressionMap.set(key, { entry: item, parsed });
      }
      continue;
    }

    const existing = plainMap.get(key);
    if (!existing || item.score > existing.score) {
      plainMap.set(key, item);
    }
  }

  return {
    plainMap,
    expressionEntries: Array.from(expressionMap.values()),
  };
}

function buildNormalizedSet(values: Set<string>): Set<string> {
  const result = new Set<string>();
  for (const val of values) {
    const norm = normalizeKeyword(val);
    if (norm) result.add(norm);
  }
  return result;
}

function buildNegativeMap(negativeAffinities?: Map<string, number>): Map<string, number> {
  const result = new Map<string, number>();
  if (!negativeAffinities) return result;
  for (const [rawKey, value] of negativeAffinities.entries()) {
    const norm = normalizeKeyword(rawKey);
    if (!norm || !Number.isFinite(value)) continue;
    result.set(norm, (result.get(norm) ?? 0) + value);
  }
  return result;
}

function interleaveColdStart(articles: RankedArticle[]): RankedArticle[] {
  const buckets = new Map<ArticleCategory, RankedArticle[]>();
  for (const category of COLD_START_CATEGORY_ORDER) {
    buckets.set(category, []);
  }

  for (const article of articles) {
    const bucket = buckets.get(article.category);
    if (bucket) {
      bucket.push(article);
    } else {
      buckets.set(article.category, [article]);
    }
  }

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => b.freshnessScore - a.freshnessScore || b.finalScore - a.finalScore);
  }

  const orderedCategories = [
    ...COLD_START_CATEGORY_ORDER,
    ...[...buckets.keys()].filter((category) => !COLD_START_CATEGORY_ORDER.includes(category)),
  ];

  const interleaved: RankedArticle[] = [];
  let round = 0;
  while (interleaved.length < articles.length) {
    let addedInRound = false;
    for (const category of orderedCategories) {
      const bucket = buckets.get(category);
      if (bucket && round < bucket.length) {
        interleaved.push(bucket[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }

  return interleaved;
}

function applyTopTenDiversityCap(sorted: RankedArticle[]): RankedArticle[] {
  const topTen: RankedArticle[] = [];
  const overflow: RankedArticle[] = [];
  const originCounts = new Map<string, number>();

  for (const article of sorted) {
    if (topTen.length >= TOP_SLOTS_CAP) {
      overflow.push(article);
      continue;
    }

    const normOrigin = article.originKeyword ? normalizeKeyword(article.originKeyword) : '';
    if (!normOrigin) {
      topTen.push(article);
      continue;
    }

    const currentCount = originCounts.get(normOrigin) ?? 0;
    if (currentCount >= MAX_PER_ORIGIN_IN_TOP_SLOTS) {
      overflow.push(article);
      continue;
    }

    originCounts.set(normOrigin, currentCount + 1);
    topTen.push(article);
  }

  return [...topTen, ...overflow];
}

/**
 * Deduplicate, optionally exclude unwanted articles, score by keyword interest + freshness,
 * and either interleave cold-start feeds or sort & enforce Top-10 originKeyword diversity cap.
 */
export function rankAndBlendArticles(
  articles: Article[],
  keywordScores: KeywordScore[],
  activeOriginKeywords: Set<string>,
  nowMs: number = Date.now(),
  exclusionCtx?: Partial<ArticleExclusionContext>
): RankedArticle[] {
  const deduped = deduplicateArticles(articles);

  const filtered = exclusionCtx
    ? filterExcludedArticles(deduped, {
        exclusionRules: exclusionCtx.exclusionRules ?? [],
        dismissedArticleIds: exclusionCtx.dismissedArticleIds ?? new Set<string>(),
        negativeAffinities: exclusionCtx.negativeAffinities ?? new Map<string, number>(),
        activeScores: exclusionCtx.activeScores ?? keywordScores,
      })
    : deduped;

  if (filtered.length === 0) return [];

  const { plainMap, expressionEntries } = buildScoreLookups(keywordScores);
  const activeOriginSet = buildNormalizedSet(activeOriginKeywords);
  const negativeMap = buildNegativeMap(exclusionCtx?.negativeAffinities);

  const scored: RankedArticle[] = filtered.map((article) => {
    const articleKeywords = collectNormalizedArticleKeywords(article);
    const matchedEntries: KeywordScore[] = [];
    const matchedKeys = new Set<string>();

    for (const kw of articleKeywords) {
      const match = plainMap.get(kw);
      if (match && !matchedKeys.has(kw)) {
        matchedKeys.add(kw);
        matchedEntries.push(match);
      }
    }

    const preparedHaystack =
      expressionEntries.length > 0 ||
      (article.originKeyword && isKeywordExpression(article.originKeyword))
        ? prepareArticleHaystack(article)
        : null;

    if (preparedHaystack) {
      for (const { entry, parsed } of expressionEntries) {
        const key = normalizeKeyword(entry.keyword);
        if (!key || matchedKeys.has(key)) continue;
        if (matchesPreparedExpression(preparedHaystack, parsed)) {
          matchedKeys.add(key);
          matchedEntries.push(entry);
        }
      }
    }

    matchedEntries.sort((a, b) => b.score - a.score || a.keyword.localeCompare(b.keyword));

    const rawInterest = matchedEntries
      .slice(0, TOP_MATCHED_KEYWORDS_LIMIT)
      .reduce((sum, entry) => sum + entry.score, 0);

    let negativePenalty = 0;
    for (const kw of articleKeywords) {
      const negVal = negativeMap.get(kw);
      if (negVal !== undefined && negVal < 0) {
        negativePenalty += negVal;
      }
    }

    const interestScore = Math.max(0, rawInterest + negativePenalty);
    const freshnessScore = computeFreshnessScore(article.publishedAt, nowMs);
    const normOrigin = article.originKeyword ? normalizeKeyword(article.originKeyword) : '';
    const originPassesExpression =
      !article.originKeyword ||
      !isKeywordExpression(article.originKeyword) ||
      (preparedHaystack !== null &&
        matchesPreparedExpression(preparedHaystack, parseKeywordExpression(article.originKeyword)));
    const dynamicBonus =
      normOrigin && activeOriginSet.has(normOrigin) && originPassesExpression
        ? DYNAMIC_ORIGIN_BONUS * freshnessScore
        : 0;

    // Recency-first personalized score:
    // - Freshness decays with a 12h half-life and strongly boosts recent articles.
    // - Interest score is log-compressed and time-modulated so stale high-interest articles
    //   cannot stay pinned above brand-new news.
    const interestTerm = Math.log1p(interestScore) * INTEREST_WEIGHT * (0.2 + 0.8 * freshnessScore);
    const finalScore = interestTerm + freshnessScore * FRESHNESS_WEIGHT + dynamicBonus;

    return {
      ...article,
      matchedKeywords: matchedEntries.map((entry) => entry.displayLabel || entry.keyword),
      interestScore,
      freshnessScore,
      finalScore,
    };
  });

  const hasPersonalizedSignal = scored.some((article) => article.interestScore > 0);
  if (!hasPersonalizedSignal) {
    return interleaveColdStart(scored);
  }

  const sorted = [...scored].sort(
    (a, b) => b.finalScore - a.finalScore || b.freshnessScore - a.freshnessScore
  );
  return applyTopTenDiversityCap(sorted);
}
