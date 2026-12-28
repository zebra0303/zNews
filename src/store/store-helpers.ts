import { generateId } from '@zebra/core';
import { extractKeywords } from '@/domain/keywords/extractor';
import { normalizeKeyword } from '@/domain/keywords/normalizer';
import {
  isKeywordExpression,
  matchesKeywordExpression,
  parseKeywordExpression,
} from '@/domain/keywords/query-expression';
import { calculateKeywordAffinities } from '@/domain/scoring/time-decay';
import type {
  Article,
  ExclusionRule,
  FeedLanguageFilter,
  InteractionEvent,
  KeywordRule,
  KeywordScore,
  RankedArticle,
  UserSettings,
} from '@/domain/types';
import type { NewsRepository, NewsStateSnapshot } from '@/repositories/types';

export const CLIENT_ENRICH_EXCLUDED_HOSTS = [
  'news.google.com',
  'news.ycombinator.com',
  'arxiv.org',
] as const;

export const CLIENT_HN_STATS_RE = /^Hacker News · \d+ points · \d+ comments$/;

export interface QuickExclusionInput {
  targetKeyword?: string;
  targetDisplayLabel?: string;
  excludePhrase: string;
}

export interface ArticleEnrichPatch {
  imageUrl?: string;
  summary?: string;
}

/**
 * Splits a comma/newline-separated keyword string into valid trimmed keywords or boolean expressions.
 */
export function parseKeywordInputList(raw: string): string[] {
  return raw
    .split(/[,\n，]+/)
    .map((item) => item.trim())
    .filter((item) => parseKeywordExpression(item).valid);
}

/**
 * Validates a comma/newline-separated keyword input, returning valid items and the first error if any.
 */
export function validateKeywordInputList(raw: string): {
  validItems: string[];
  firstError: string | null;
} {
  const parts = raw
    .split(/[,\n，]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const validItems: string[] = [];
  let firstError: string | null = null;

  for (const part of parts) {
    const parsed = parseKeywordExpression(part);
    if (parsed.valid) {
      validItems.push(part);
    } else if (!firstError) {
      firstError = parsed.error ?? '유효한 키워드를 입력해 주세요.';
    }
  }

  return { validItems, firstError };
}

export function isClientEnrichableArticle(article: Article): boolean {
  const needsImage = !article.imageUrl;
  const trimmedSummary = article.summary.trim();
  const needsSummary =
    !trimmedSummary ||
    (article.source === 'hn' &&
      (trimmedSummary === 'Hacker News top story' || CLIENT_HN_STATS_RE.test(trimmedSummary)));
  if (!needsImage && !needsSummary) return false;

  try {
    const parsed = new URL(article.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (
      CLIENT_ENRICH_EXCLUDED_HOSTS.some(
        (excluded) => host === excluded || host.endsWith(`.${excluded}`)
      )
    ) {
      return false;
    }
    if (parsed.pathname.toLowerCase().endsWith('.pdf')) return false;
    return true;
  } catch {
    return false;
  }
}

export function applyArticleEnrichPatch(
  item: Article,
  enrichedMap: Record<string, ArticleEnrichPatch>
): Article {
  const patch = enrichedMap[item.id];
  if (!patch) return item;
  const nextImageUrl = item.imageUrl ?? patch.imageUrl;
  const nextSummary =
    patch.summary &&
    (!item.summary.trim() ||
      (item.source === 'hn' &&
        (item.summary.trim() === 'Hacker News top story' ||
          CLIENT_HN_STATS_RE.test(item.summary.trim()))))
      ? patch.summary
      : item.summary;
  if (nextImageUrl === item.imageUrl && nextSummary === item.summary) {
    return item;
  }
  return {
    ...item,
    summary: nextSummary,
    ...(nextImageUrl ? { imageUrl: nextImageUrl } : {}),
  };
}

/**
 * Applies an immutable article transform across `defaultArticles` and every cached dynamic bucket,
 * preserving referential equality for untouched buckets.
 */
export function mapArticlesAcrossBuckets(
  defaultArticles: Article[],
  dynamicArticlesByKey: Record<string, { articles: Article[]; fetchedAt: number }>,
  mapper: (article: Article) => Article
): {
  defaultArticles: Article[];
  dynamicArticlesByKey: Record<string, { articles: Article[]; fetchedAt: number }>;
} {
  let defaultChanged = false;
  const nextDefault = defaultArticles.map((item) => {
    const updated = mapper(item);
    if (updated !== item) defaultChanged = true;
    return updated;
  });

  let dynamicChanged = false;
  const nextDynamic: Record<string, { articles: Article[]; fetchedAt: number }> = {};
  for (const [key, entry] of Object.entries(dynamicArticlesByKey)) {
    let bucketChanged = false;
    const mapped = entry.articles.map((item) => {
      const updated = mapper(item);
      if (updated !== item) bucketChanged = true;
      return updated;
    });
    if (bucketChanged) {
      dynamicChanged = true;
      nextDynamic[key] = { ...entry, articles: mapped };
    } else {
      nextDynamic[key] = entry;
    }
  }

  return {
    defaultArticles: defaultChanged ? nextDefault : defaultArticles,
    dynamicArticlesByKey: dynamicChanged ? nextDynamic : dynamicArticlesByKey,
  };
}

// Delegate ID generation to @zebra/core UUID v7 for consistent time-sortable IDs across zebra apps
export function createId(prefix?: string, nowMs?: number): string {
  void prefix;
  void nowMs;
  return generateId();
}

export function computeAffinityState(
  events: InteractionEvent[],
  rules: KeywordRule[],
  settings: UserSettings,
  nowMs: number
): { keywordScores: KeywordScore[]; negativeAffinities: Record<string, number> } {
  const { activeScores, negativeAffinities } = calculateKeywordAffinities(
    events,
    rules,
    settings.halfLifeDays,
    nowMs
  );
  return {
    keywordScores: activeScores,
    negativeAffinities: Object.fromEntries(negativeAffinities.entries()),
  };
}

/**
 * Merges plain article keywords with matched boolean expressions while suppressing
 * plain keywords already covered by any matched expression's terms
 * (e.g., clicking an article matched by "구글 -매수 -매도 -주식" boosts that expression
 * and distinct topics like "구글 딥마인드", without creating/boosting unfiltered "구글").
 */
export function mergeKeywordsWithMatchedExpressions(
  plainKeywords: string[],
  matchedExpressions: string[]
): string[] {
  if (matchedExpressions.length === 0) {
    return plainKeywords;
  }

  const suppressedPlain = new Set<string>();
  for (const expr of matchedExpressions) {
    const parsed = parseKeywordExpression(expr);
    if (!parsed.isExpression || !parsed.valid) continue;
    for (const term of parsed.positiveTerms) {
      const norm = normalizeKeyword(term);
      if (norm) suppressedPlain.add(norm);
    }
    for (const term of parsed.negativeTerms) {
      const norm = normalizeKeyword(term);
      if (norm) suppressedPlain.add(norm);
    }
  }

  const merged: string[] = [];
  const seen = new Set<string>();

  for (const kw of plainKeywords) {
    const trimmed = kw.trim();
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm) || suppressedPlain.has(norm)) continue;
    seen.add(norm);
    merged.push(trimmed);
  }

  for (const expr of matchedExpressions) {
    const trimmed = expr.trim();
    const norm = normalizeKeyword(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    merged.push(trimmed);
  }

  return merged;
}

export function resolveArticleKeywords(
  article: Article,
  activeKeywordScores?: KeywordScore[]
): string[] {
  const base =
    article.keywords.length > 0
      ? [...article.keywords]
      : extractKeywords({ title: article.title, summary: article.summary });

  const matchedExpressions: string[] = [];
  const seenExpr = new Set<string>();

  const tryAddExpression = (rawExpr: string | undefined) => {
    const label = rawExpr?.trim() ?? '';
    if (!label || !isKeywordExpression(label)) return;
    const norm = normalizeKeyword(label);
    if (!norm || seenExpr.has(norm)) return;
    if (matchesKeywordExpression(article, label)) {
      seenExpr.add(norm);
      matchedExpressions.push(label);
    }
  };

  if (activeKeywordScores && activeKeywordScores.length > 0) {
    for (const item of activeKeywordScores) {
      if (item.status === 'muted') continue;
      tryAddExpression(item.displayLabel.trim() || item.keyword);
    }
  }

  // Also respect an expression originKeyword even before activeKeywordScores includes it.
  if (activeKeywordScores !== undefined) {
    tryAddExpression(article.originKeyword);
  }

  return mergeKeywordsWithMatchedExpressions(base, matchedExpressions);
}

export function buildExclusionRule(
  input: QuickExclusionInput,
  timestamp: number
): ExclusionRule | null {
  const excludePhrase = input.excludePhrase.trim();
  if (!excludePhrase) {
    return null;
  }
  const targetNorm = input.targetKeyword ? normalizeKeyword(input.targetKeyword) : '';
  if (!targetNorm) {
    return {
      id: createId('excl', timestamp),
      excludePhrase,
      createdAt: timestamp,
    };
  }
  return {
    id: createId('excl', timestamp),
    targetKeyword: targetNorm,
    targetDisplayLabel:
      input.targetDisplayLabel?.trim() || input.targetKeyword?.trim() || targetNorm,
    excludePhrase,
    createdAt: timestamp,
  };
}

export function getKeywordFromQueryKey(queryKey: string): string {
  const colonIdx = queryKey.indexOf(':');
  const rawKeyword = colonIdx === -1 ? queryKey : queryKey.slice(colonIdx + 1);
  return normalizeKeyword(rawKeyword);
}

export function pruneDynamicCacheForKeyword(
  cache: Record<string, { articles: Article[]; fetchedAt: number }>,
  normalizedKeyword: string
): Record<string, { articles: Article[]; fetchedAt: number }> {
  let changed = false;
  const next: Record<string, { articles: Article[]; fetchedAt: number }> = {};
  for (const [key, value] of Object.entries(cache)) {
    if (getKeywordFromQueryKey(key) === normalizedKeyword) {
      changed = true;
      continue;
    }
    next[key] = value;
  }
  return changed ? next : cache;
}

export function upsertRuleInList(rules: KeywordRule[], rule: KeywordRule): KeywordRule[] {
  const filtered = rules.filter((item) => normalizeKeyword(item.keyword) !== rule.keyword);
  return [...filtered, rule];
}

export function matchesLanguage(article: Article, language: FeedLanguageFilter): boolean {
  return language === 'all' || article.language === language;
}

export function matchesKeywordFilter(article: RankedArticle, filter: string | null): boolean {
  if (!filter) return true;
  const parsedFilter = parseKeywordExpression(filter);
  if (parsedFilter.isExpression && parsedFilter.valid) {
    return matchesKeywordExpression(article, parsedFilter);
  }
  const normFilter = normalizeKeyword(filter);
  if (!normFilter) return true;
  if (article.matchedKeywords.some((kw) => normalizeKeyword(kw) === normFilter)) {
    return true;
  }
  if (article.keywords.some((kw) => normalizeKeyword(kw) === normFilter)) {
    return true;
  }
  return article.originKeyword ? normalizeKeyword(article.originKeyword) === normFilter : false;
}

export function matchesSearchQuery(article: Article, rawQuery: string): boolean {
  const query = rawQuery.trim();
  if (!query) return true;

  const parsed = parseKeywordExpression(query);
  if (parsed.isExpression && parsed.valid) {
    return matchesKeywordExpression(article, parsed, { includeMetadata: true });
  }

  const lower = query.toLowerCase();
  const tokens = lower
    .split(/[\s|&+()"]+/)
    .map((t) => t.replace(/^-+/, ''))
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = [
    article.title,
    article.summary,
    article.sourceLabel,
    article.originKeyword ?? '',
    ...article.keywords,
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

export async function loadSnapshotFromRepo(repo: NewsRepository): Promise<NewsStateSnapshot> {
  if (typeof repo.getStateSnapshot === 'function') {
    return repo.getStateSnapshot();
  }
  const [events, bookmarks, rules, exclusionRules, dismissedArticleIds, settings] =
    await Promise.all([
      repo.getEvents(),
      repo.getBookmarks(),
      repo.getKeywordRules(),
      repo.getExclusionRules(),
      repo.getDismissedArticleIds(),
      repo.getSettings(),
    ]);
  const readArticleIds = Array.from(
    new Set(events.filter((e) => e.type === 'click').map((e) => e.articleId))
  );
  return {
    events,
    readArticleIds,
    bookmarks,
    rules,
    exclusionRules,
    dismissedArticleIds,
    settings,
  };
}
