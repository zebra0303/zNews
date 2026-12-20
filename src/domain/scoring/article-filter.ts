import { normalizeKeyword } from '../keywords/normalizer';
import type { Article, ExclusionReason, ExclusionRule, KeywordScore } from '../types';

export const NEGATIVE_INTEREST_EXCLUDE_THRESHOLD = -0.75;

export interface ArticleExclusionContext {
  exclusionRules: ExclusionRule[];
  dismissedArticleIds: Set<string>;
  negativeAffinities: Map<string, number>;
  activeScores: KeywordScore[];
}

export interface ArticleExclusionResult {
  excluded: boolean;
  reason?: ExclusionReason;
  matchedRuleId?: string;
}

interface PreparedExclusionLookups {
  scoreMap: Map<string, KeywordScore>;
  negMap: Map<string, number>;
}

/** Lowercase text and collapse repeated whitespace for substring matching. */
export function normalizeSearchableText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function mergeKoreanModelSpacing(text: string): string {
  return text.replace(/([가-힣]+)\s+([a-z]?\d+[a-z]?)\b/gi, '$1$2');
}

function buildLookups(ctx: ArticleExclusionContext): PreparedExclusionLookups {
  const scoreMap = new Map<string, KeywordScore>();
  for (const item of ctx.activeScores) {
    const key = normalizeKeyword(item.keyword);
    if (!key) continue;
    const existing = scoreMap.get(key);
    if (
      !existing ||
      (item.status === 'pinned' && existing.status !== 'pinned') ||
      ((item.status === 'pinned' || existing.status !== 'pinned') && item.score > existing.score)
    ) {
      scoreMap.set(key, item);
    }
  }

  const negMap = new Map<string, number>();
  for (const [rawKey, value] of ctx.negativeAffinities.entries()) {
    const key = normalizeKeyword(rawKey);
    if (!key || !Number.isFinite(value)) continue;
    negMap.set(key, (negMap.get(key) ?? 0) + value);
  }

  return { scoreMap, negMap };
}

function collectArticleKeywordSet(article: Article): Set<string> {
  const set = new Set<string>();
  for (const kw of article.keywords) {
    const norm = normalizeKeyword(kw);
    if (norm) set.add(norm);
  }
  if (article.originKeyword) {
    const normOrigin = normalizeKeyword(article.originKeyword);
    if (normOrigin) set.add(normOrigin);
  }
  return set;
}

function evaluateWithLookups(
  article: Article,
  ctx: ArticleExclusionContext,
  lookups: PreparedExclusionLookups
): ArticleExclusionResult {
  if (ctx.dismissedArticleIds.has(article.id)) {
    return { excluded: true, reason: 'dismissed' };
  }

  const haystack = normalizeSearchableText(`${article.title} ${article.summary}`);
  const compactHaystack = normalizeKeyword(haystack);
  const articleKeywordSet = collectArticleKeywordSet(article);

  for (const rule of ctx.exclusionRules) {
    const phrase = normalizeSearchableText(rule.excludePhrase);
    if (!phrase) continue;

    const compactPhrase = mergeKoreanModelSpacing(phrase);
    const matchesPhrase =
      haystack.includes(phrase) || compactHaystack.includes(compactPhrase);
    if (!matchesPhrase) continue;

    const normTarget = rule.targetKeyword ? normalizeKeyword(rule.targetKeyword) : '';
    if (!normTarget) {
      return {
        excluded: true,
        reason: 'global_phrase',
        matchedRuleId: rule.id,
      };
    }

    const relatesToTarget =
      articleKeywordSet.has(normTarget) ||
      haystack.includes(normTarget) ||
      compactHaystack.includes(normTarget);
    if (relatesToTarget) {
      return {
        excluded: true,
        reason: 'keyword_phrase',
        matchedRuleId: rule.id,
      };
    }
  }

  let positiveSum = 0;
  let negativeSum = 0;
  for (const kw of articleKeywordSet) {
    const scoreEntry = lookups.scoreMap.get(kw);
    if (scoreEntry) {
      if (scoreEntry.status === 'pinned') {
        return { excluded: false };
      }
      if (scoreEntry.status !== 'muted') {
        positiveSum += scoreEntry.score;
      }
    }

    const negValue = lookups.negMap.get(kw);
    if (negValue !== undefined && negValue < 0) {
      negativeSum += negValue;
    }
  }

  const netAffinity = positiveSum + negativeSum;
  if (negativeSum < 0 && netAffinity < NEGATIVE_INTEREST_EXCLUDE_THRESHOLD) {
    return { excluded: true, reason: 'negative_interest' };
  }

  return { excluded: false };
}

/**
 * Evaluate whether an article should be excluded by dismissed IDs,
 * global/conditional phrase rules, or negative keyword affinity.
 */
export function evaluateArticleExclusion(
  article: Article,
  ctx: ArticleExclusionContext
): ArticleExclusionResult {
  const lookups = buildLookups(ctx);
  return evaluateWithLookups(article, ctx, lookups);
}

/** Filter out all articles excluded under the given exclusion context. */
export function filterExcludedArticles<T extends Article>(
  articles: T[],
  ctx: ArticleExclusionContext
): T[] {
  if (articles.length === 0) return [];
  const lookups = buildLookups(ctx);
  return articles.filter((article) => !evaluateWithLookups(article, ctx, lookups).excluded);
}
