import { containsHangul, normalizeKeyword } from '../keywords/normalizer';
import type {
  ArticleLanguage,
  DynamicQuerySpec,
  FeedLanguageFilter,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  KeywordScore,
} from '../types';

export const MS_PER_DAY = 86_400_000;
export const MIN_HALF_LIFE_DAYS = 7;
export const MAX_HALF_LIFE_DAYS = 35;
export const DEFAULT_HALF_LIFE_DAYS = 21;

export const MIN_MAX_DYNAMIC_KEYWORDS = 1;
export const MAX_MAX_DYNAMIC_KEYWORDS = 12;
export const DEFAULT_MAX_DYNAMIC_KEYWORDS = 10;

export const PINNED_SCORE_FLOOR = 2.0;
export const ACTIVE_SCORE_THRESHOLD = 0.05;
export const DYNAMIC_QUERY_MIN_SCORE = 0.5;

export const EVENT_WEIGHTS: Record<InteractionType, number> = {
  click: 1.0,
  bookmark: 2.5,
  like: 2.5,
  manual_boost: 3.0,
  dislike: -1.5,
};

interface KeywordAccumulator {
  keyword: string;
  rawScore: number;
  rawEventCount: number;
  lastInteractedAt: number;
  latestPositiveAt: number;
  latestPositiveLabel?: string;
  latestAnyAt: number;
  latestAnyLabel?: string;
}

/** Clamp half-life days to [7, 35], defaulting non-finite values to 21. */
export function clampHalfLifeDays(days: number): number {
  if (!Number.isFinite(days)) {
    return DEFAULT_HALF_LIFE_DAYS;
  }
  return Math.min(MAX_HALF_LIFE_DAYS, Math.max(MIN_HALF_LIFE_DAYS, Math.round(days)));
}

/** Clamp max dynamic keywords count to [1, 12], defaulting non-finite values to 10. */
export function clampMaxDynamicKeywords(count: number): number {
  if (!Number.isFinite(count)) {
    return DEFAULT_MAX_DYNAMIC_KEYWORDS;
  }
  return Math.min(MAX_MAX_DYNAMIC_KEYWORDS, Math.max(MIN_MAX_DYNAMIC_KEYWORDS, Math.round(count)));
}

/** Compute exponential half-life decay factor: 0.5 ^ (elapsedDays / safeHalfLife). */
export function computeDecayFactor(elapsedMs: number, halfLifeDays: number): number {
  const safeHalfLife = clampHalfLifeDays(halfLifeDays);
  if (!Number.isFinite(elapsedMs)) {
    return elapsedMs > 0 ? 0 : 1;
  }
  const elapsedDays = Math.max(0, elapsedMs / MS_PER_DAY);
  return Math.pow(0.5, elapsedDays / safeHalfLife);
}

function buildRuleMap(rules: KeywordRule[]): Map<string, KeywordRule> {
  const ruleMap = new Map<string, KeywordRule>();
  for (const rule of rules) {
    const canonical = normalizeKeyword(rule.keyword);
    if (!canonical) continue;
    const existing = ruleMap.get(canonical);
    if (!existing || rule.updatedAt >= existing.updatedAt) {
      ruleMap.set(canonical, rule);
    }
  }
  return ruleMap;
}

function compareKeywordScores(a: KeywordScore, b: KeywordScore): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  if (b.lastInteractedAt !== a.lastInteractedAt) {
    return b.lastInteractedAt - a.lastInteractedAt;
  }
  return a.keyword.localeCompare(b.keyword);
}

function resolveDisplayLabel(acc: KeywordAccumulator, pinnedRule?: KeywordRule): string {
  if (acc.latestPositiveLabel) {
    return acc.latestPositiveLabel;
  }
  if (pinnedRule?.displayLabel.trim()) {
    return pinnedRule.displayLabel.trim();
  }
  return acc.latestAnyLabel || acc.keyword;
}

/**
 * Compute time-decayed active keyword scores and negative affinity penalties
 * from user interaction events and pin/mute keyword rules.
 */
export function calculateKeywordAffinities(
  events: InteractionEvent[],
  rules: KeywordRule[],
  halfLifeDays: number,
  nowMs: number = Date.now()
): { activeScores: KeywordScore[]; negativeAffinities: Map<string, number> } {
  const safeHalfLife = clampHalfLifeDays(halfLifeDays);
  const ruleMap = buildRuleMap(rules);
  const accumulators = new Map<string, KeywordAccumulator>();

  for (const event of events) {
    const weight = Number.isFinite(event.weight) ? event.weight : EVENT_WEIGHTS[event.type] ?? 0;
    const decayFactor = computeDecayFactor(nowMs - event.timestamp, safeHalfLife);
    const contribution = weight * decayFactor;

    const seenInEvent = new Set<string>();
    for (const rawKeyword of event.keywords) {
      const canonical = normalizeKeyword(rawKeyword);
      if (!canonical || seenInEvent.has(canonical)) continue;
      seenInEvent.add(canonical);

      if (ruleMap.get(canonical)?.status === 'muted') {
        continue;
      }

      const trimmedLabel = rawKeyword.trim() || canonical;
      let acc = accumulators.get(canonical);
      if (!acc) {
        acc = {
          keyword: canonical,
          rawScore: 0,
          rawEventCount: 0,
          lastInteractedAt: event.timestamp,
          latestPositiveAt: Number.NEGATIVE_INFINITY,
          latestAnyAt: Number.NEGATIVE_INFINITY,
        };
        accumulators.set(canonical, acc);
      }

      acc.rawScore += contribution;
      acc.rawEventCount += 1;
      if (event.timestamp > acc.lastInteractedAt) {
        acc.lastInteractedAt = event.timestamp;
      }
      if (event.timestamp >= acc.latestAnyAt) {
        acc.latestAnyAt = event.timestamp;
        acc.latestAnyLabel = trimmedLabel;
      }
      if (weight > 0 && event.timestamp >= acc.latestPositiveAt) {
        acc.latestPositiveAt = event.timestamp;
        acc.latestPositiveLabel = trimmedLabel;
      }
    }
  }

  const activeScores: KeywordScore[] = [];
  const negativeAffinities = new Map<string, number>();

  for (const acc of accumulators.values()) {
    const rule = ruleMap.get(acc.keyword);
    if (rule?.status === 'muted') continue;

    if (rule?.status === 'pinned') {
      activeScores.push({
        keyword: acc.keyword,
        displayLabel: resolveDisplayLabel(acc, rule),
        score: Math.max(acc.rawScore, PINNED_SCORE_FLOOR),
        rawEventCount: acc.rawEventCount,
        lastInteractedAt: Math.max(acc.lastInteractedAt, rule.updatedAt),
        status: 'pinned',
      });
      continue;
    }

    if (acc.rawScore >= ACTIVE_SCORE_THRESHOLD) {
      activeScores.push({
        keyword: acc.keyword,
        displayLabel: resolveDisplayLabel(acc),
        score: acc.rawScore,
        rawEventCount: acc.rawEventCount,
        lastInteractedAt: acc.lastInteractedAt,
      });
    } else if (acc.rawScore < 0) {
      negativeAffinities.set(acc.keyword, acc.rawScore);
    }
  }

  // Ensure pinned keywords with zero events still appear in activeScores with floor score.
  for (const [canonical, rule] of ruleMap.entries()) {
    if (rule.status !== 'pinned' || accumulators.has(canonical)) {
      continue;
    }
    activeScores.push({
      keyword: canonical,
      displayLabel: rule.displayLabel.trim() || canonical,
      score: PINNED_SCORE_FLOOR,
      rawEventCount: 0,
      lastInteractedAt: rule.updatedAt,
      status: 'pinned',
    });
  }

  activeScores.sort(compareKeywordScores);
  return { activeScores, negativeAffinities };
}

/** Return active time-decayed keyword scores sorted by score descending. */
export function calculateKeywordScores(
  events: InteractionEvent[],
  rules: KeywordRule[],
  halfLifeDays: number,
  nowMs: number = Date.now()
): KeywordScore[] {
  return calculateKeywordAffinities(events, rules, halfLifeDays, nowMs).activeScores;
}

/**
 * Select top dynamic search query specs from scored keywords and route each
 * query to the appropriate Google News language feed.
 */
export function selectDynamicQuerySpecs(
  scores: KeywordScore[],
  maxDynamicKeywords: number,
  languageFilter: FeedLanguageFilter
): DynamicQuerySpec[] {
  const limit = clampMaxDynamicKeywords(maxDynamicKeywords);
  const sorted = [...scores].sort(compareKeywordScores);
  const specs: DynamicQuerySpec[] = [];
  const seenKeys = new Set<string>();

  for (const item of sorted) {
    if (specs.length >= limit) break;
    if (item.status === 'muted') continue;
    if (item.status !== 'pinned' && item.score < DYNAMIC_QUERY_MIN_SCORE) continue;

    const isHangul = containsHangul(item.displayLabel || item.keyword);
    if (isHangul && languageFilter === 'en') {
      continue;
    }

    const lang: ArticleLanguage = isHangul
      ? 'ko'
      : languageFilter === 'ko'
        ? 'ko'
        : 'en';
    const queryKey = `${lang}:${item.keyword}`;
    if (seenKeys.has(queryKey)) continue;
    seenKeys.add(queryKey);

    specs.push({
      keyword: item.keyword,
      displayLabel: item.displayLabel,
      lang,
      queryKey,
    });
  }

  return specs;
}
