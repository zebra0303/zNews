import { describe, expect, it } from 'vitest';
import type { InteractionEvent, KeywordRule, KeywordScore } from '../types';
import {
  ACTIVE_SCORE_THRESHOLD,
  DEFAULT_HALF_LIFE_DAYS,
  DEFAULT_MAX_DYNAMIC_KEYWORDS,
  DYNAMIC_QUERY_MIN_SCORE,
  EVENT_WEIGHTS,
  MAX_HALF_LIFE_DAYS,
  MAX_MAX_DYNAMIC_KEYWORDS,
  MIN_HALF_LIFE_DAYS,
  MIN_MAX_DYNAMIC_KEYWORDS,
  MS_PER_DAY,
  PINNED_SCORE_FLOOR,
  calculateKeywordAffinities,
  calculateKeywordScores,
  clampHalfLifeDays,
  clampMaxDynamicKeywords,
  computeDecayFactor,
  selectDynamicQuerySpecs,
} from './time-decay';

const NOW = Date.UTC(2026, 11, 20, 0, 0, 0);

function makeEvent(
  overrides: Partial<InteractionEvent> & Pick<InteractionEvent, 'keywords' | 'type'>
): InteractionEvent {
  return {
    id: overrides.id ?? `evt-${Math.random().toString(36).slice(2)}`,
    articleId: overrides.articleId ?? 'article-1',
    keywords: overrides.keywords,
    type: overrides.type,
    weight: overrides.weight ?? EVENT_WEIGHTS[overrides.type],
    timestamp: overrides.timestamp ?? NOW,
  };
}

describe('time-decay constants and clamping helpers', () => {
  it('exports the expected constants and event weights', () => {
    expect(MS_PER_DAY).toBe(86_400_000);
    expect(MIN_HALF_LIFE_DAYS).toBe(7);
    expect(MAX_HALF_LIFE_DAYS).toBe(35);
    expect(DEFAULT_HALF_LIFE_DAYS).toBe(21);
    expect(MIN_MAX_DYNAMIC_KEYWORDS).toBe(1);
    expect(MAX_MAX_DYNAMIC_KEYWORDS).toBe(12);
    expect(DEFAULT_MAX_DYNAMIC_KEYWORDS).toBe(10);
    expect(PINNED_SCORE_FLOOR).toBe(2.0);
    expect(ACTIVE_SCORE_THRESHOLD).toBe(0.05);
    expect(DYNAMIC_QUERY_MIN_SCORE).toBe(0.5);
    expect(EVENT_WEIGHTS).toEqual({
      click: 1.0,
      bookmark: 2.5,
      like: 2.5,
      manual_boost: 3.0,
      dislike: -1.5,
    });
  });

  it('clamps halfLifeDays to [7, 35] and defaults non-finite values to 21', () => {
    expect(clampHalfLifeDays(2)).toBe(7);
    expect(clampHalfLifeDays(7)).toBe(7);
    expect(clampHalfLifeDays(20.6)).toBe(21);
    expect(clampHalfLifeDays(35)).toBe(35);
    expect(clampHalfLifeDays(100)).toBe(35);
    expect(clampHalfLifeDays(Number.NaN)).toBe(21);
    expect(clampHalfLifeDays(Number.POSITIVE_INFINITY)).toBe(21);
    expect(clampHalfLifeDays(Number.NEGATIVE_INFINITY)).toBe(21);
  });

  it('clamps maxDynamicKeywords to [1, 12] and defaults non-finite values to 10', () => {
    expect(clampMaxDynamicKeywords(0)).toBe(1);
    expect(clampMaxDynamicKeywords(-5)).toBe(1);
    expect(clampMaxDynamicKeywords(1)).toBe(1);
    expect(clampMaxDynamicKeywords(6.4)).toBe(6);
    expect(clampMaxDynamicKeywords(12)).toBe(12);
    expect(clampMaxDynamicKeywords(25)).toBe(12);
    expect(clampMaxDynamicKeywords(Number.NaN)).toBe(10);
    expect(clampMaxDynamicKeywords(Number.POSITIVE_INFINITY)).toBe(10);
  });

  it('computes exact exponential half-life decay factor', () => {
    expect(computeDecayFactor(0, 21)).toBe(1);
    expect(computeDecayFactor(-5 * MS_PER_DAY, 21)).toBe(1);
    expect(computeDecayFactor(21 * MS_PER_DAY, 21)).toBeCloseTo(0.5, 10);
    expect(computeDecayFactor(42 * MS_PER_DAY, 21)).toBeCloseTo(0.25, 10);
    expect(computeDecayFactor(7 * MS_PER_DAY, 7)).toBeCloseTo(0.5, 10);
  });
});

describe('calculateKeywordScores and calculateKeywordAffinities', () => {
  it('MANDATORY INVARIANT: 1,000 old clicks on 아이폰17 (365d ago) lose to 1 fresh click on 아이폰18 (today) across H=21, 30, 35', () => {
    const oldEvents: InteractionEvent[] = Array.from({ length: 1000 }, (_, i) =>
      makeEvent({
        id: `old-${i}`,
        articleId: `old-article-${i}`,
        keywords: ['아이폰17'],
        type: 'click',
        weight: 1.0,
        timestamp: NOW - 365 * MS_PER_DAY,
      })
    );
    const freshEvent = makeEvent({
      id: 'fresh-1',
      articleId: 'fresh-article',
      keywords: ['아이폰18'],
      type: 'click',
      weight: 1.0,
      timestamp: NOW,
    });

    const events = [...oldEvents, freshEvent];

    for (const halfLife of [21, 30, 35]) {
      const scores = calculateKeywordScores(events, [], halfLife, NOW);
      const scoreMap = new Map(scores.map((item) => [item.keyword, item.score]));
      const iphone18Score = scoreMap.get('아이폰18');
      const iphone17Score = scoreMap.get('아이폰17') ?? 0;

      expect(iphone18Score).toBe(1.0);
      expect(iphone18Score!).toBeGreaterThan(iphone17Score);
      expect(scores[0]?.keyword).toBe('아이폰18');
    }
  });

  it('differentiates event weights and deduplicates duplicate normalized keywords within a single event', () => {
    const events: InteractionEvent[] = [
      makeEvent({ keywords: ['ClickTopic'], type: 'click', timestamp: NOW }),
      makeEvent({ keywords: ['BookmarkTopic'], type: 'bookmark', timestamp: NOW }),
      makeEvent({ keywords: ['LikeTopic'], type: 'like', timestamp: NOW }),
      makeEvent({ keywords: ['BoostTopic'], type: 'manual_boost', timestamp: NOW }),
      makeEvent({
        keywords: ['아이폰 18', '아이폰18', '아이폰18'],
        type: 'click',
        timestamp: NOW,
      }),
    ];

    const scores = calculateKeywordScores(events, [], 21, NOW);
    const byKeyword = new Map(scores.map((s) => [s.keyword, s]));

    expect(byKeyword.get('boosttopic')?.score).toBeCloseTo(3.0, 10);
    expect(byKeyword.get('bookmarktopic')?.score).toBeCloseTo(2.5, 10);
    expect(byKeyword.get('liketopic')?.score).toBeCloseTo(2.5, 10);
    expect(byKeyword.get('clicktopic')?.score).toBeCloseTo(1.0, 10);
    expect(byKeyword.get('아이폰18')?.score).toBeCloseTo(1.0, 10);
    expect(byKeyword.get('아이폰18')?.rawEventCount).toBe(1);
  });

  it('handles negative dislike events with decay and separates net negative scores into negativeAffinities', () => {
    const events: InteractionEvent[] = [
      // Pure dislike today -> -1.5, surfaces in negativeAffinities and stays out of activeScores
      makeEvent({
        keywords: ['Crypto'],
        type: 'dislike',
        timestamp: NOW,
      }),
      // Dislike 21 days ago -> -0.75 decayed
      makeEvent({
        keywords: ['NFT'],
        type: 'dislike',
        timestamp: NOW - 21 * MS_PER_DAY,
      }),
      // Positive 2.5 minus dislike 1.5 at NOW -> +1.0 stays in activeScores and NOT in negativeAffinities
      makeEvent({
        keywords: ['Rust'],
        type: 'like',
        timestamp: NOW,
      }),
      makeEvent({
        keywords: ['rust'],
        type: 'dislike',
        timestamp: NOW,
      }),
      // Positive event older than negative event still keeps positive displayLabel
      makeEvent({
        keywords: ['TypeScript'],
        type: 'like',
        timestamp: NOW - 1000,
      }),
      makeEvent({
        keywords: ['typescript'],
        type: 'dislike',
        timestamp: NOW,
      }),
    ];

    const { activeScores, negativeAffinities } = calculateKeywordAffinities(events, [], 21, NOW);
    const activeMap = new Map(activeScores.map((s) => [s.keyword, s]));

    expect(activeMap.has('crypto')).toBe(false);
    expect(activeMap.has('nft')).toBe(false);
    expect(activeMap.get('rust')?.score).toBeCloseTo(1.0, 10);
    expect(activeMap.get('rust')?.displayLabel).toBe('Rust');
    expect(activeMap.get('typescript')?.displayLabel).toBe('TypeScript');
    expect(activeMap.get('typescript')?.score).toBeCloseTo(
      2.5 * computeDecayFactor(1000, 21) - 1.5,
      10
    );

    expect(negativeAffinities.get('crypto')).toBeCloseTo(-1.5, 10);
    expect(negativeAffinities.get('nft')).toBeCloseTo(-0.75, 10);
    expect(negativeAffinities.has('rust')).toBe(false);
  });

  it('excludes muted keywords completely and enforces PINNED_SCORE_FLOOR (2.0) on pinned keywords', () => {
    const rules: KeywordRule[] = [
      {
        keyword: 'MutedTopic',
        displayLabel: 'MutedTopic',
        status: 'muted',
        updatedAt: NOW - 1000,
      },
      {
        keyword: 'MutedDisliked',
        displayLabel: 'MutedDisliked',
        status: 'muted',
        updatedAt: NOW - 1000,
      },
      {
        keyword: 'PinnedZero',
        displayLabel: 'PinnedZero',
        status: 'pinned',
        updatedAt: NOW - 5000,
      },
      {
        keyword: 'PinnedDisliked',
        displayLabel: 'PinnedDisliked',
        status: 'pinned',
        updatedAt: NOW - 2000,
      },
      {
        keyword: 'PinnedBoosted',
        displayLabel: 'PinnedBoosted',
        status: 'pinned',
        updatedAt: NOW - 1000,
      },
    ];

    const events: InteractionEvent[] = [
      makeEvent({ keywords: ['MutedTopic'], type: 'manual_boost', timestamp: NOW }),
      makeEvent({ keywords: ['MutedDisliked'], type: 'dislike', timestamp: NOW }),
      makeEvent({ keywords: ['PinnedDisliked'], type: 'dislike', timestamp: NOW }),
      makeEvent({ keywords: ['PinnedBoosted'], type: 'manual_boost', timestamp: NOW }),
    ];

    const { activeScores, negativeAffinities } = calculateKeywordAffinities(events, rules, 21, NOW);
    const activeMap = new Map(activeScores.map((s) => [s.keyword, s]));

    expect(activeMap.has('mutedtopic')).toBe(false);
    expect(activeMap.has('muteddisliked')).toBe(false);
    expect(negativeAffinities.has('mutedtopic')).toBe(false);
    expect(negativeAffinities.has('muteddisliked')).toBe(false);

    expect(activeMap.get('pinnedzero')).toMatchObject({
      keyword: 'pinnedzero',
      displayLabel: 'PinnedZero',
      score: PINNED_SCORE_FLOOR,
      rawEventCount: 0,
      status: 'pinned',
    });

    expect(activeMap.get('pinneddisliked')).toMatchObject({
      keyword: 'pinneddisliked',
      score: PINNED_SCORE_FLOOR,
      status: 'pinned',
    });
    expect(negativeAffinities.has('pinneddisliked')).toBe(false);

    expect(activeMap.get('pinnedboosted')).toMatchObject({
      keyword: 'pinnedboosted',
      score: 3.0,
      status: 'pinned',
    });
  });

  it('filters out scores below ACTIVE_SCORE_THRESHOLD (0.05) and sorts by score desc then lastInteractedAt desc', () => {
    const events: InteractionEvent[] = [
      // At half-life 7d, 42 days is 6 half-lives -> 1.0 * (0.5^6) = 0.015625 < 0.05
      makeEvent({
        keywords: ['TooOld'],
        type: 'click',
        timestamp: NOW - 42 * MS_PER_DAY,
      }),
      makeEvent({
        keywords: ['OlderTie'],
        type: 'click',
        timestamp: NOW - 2000,
      }),
      makeEvent({
        keywords: ['NewerTie'],
        type: 'click',
        timestamp: NOW - 1000,
      }),
    ];

    const scores = calculateKeywordScores(events, [], 7, NOW);
    expect(scores.map((s) => s.keyword)).toEqual(['newertie', 'oldertie']);
  });
});

describe('selectDynamicQuerySpecs', () => {
  const sampleScores: KeywordScore[] = [
    {
      keyword: '아이폰18',
      displayLabel: '아이폰18',
      score: 4.5,
      rawEventCount: 3,
      lastInteractedAt: NOW,
    },
    {
      keyword: 'rust',
      displayLabel: 'Rust',
      score: 3.2,
      rawEventCount: 2,
      lastInteractedAt: NOW - 1000,
    },
    {
      keyword: 'pinnedlow',
      displayLabel: 'PinnedLow',
      score: 2.0,
      rawEventCount: 0,
      lastInteractedAt: NOW - 2000,
      status: 'pinned',
    },
    {
      keyword: 'belowthreshold',
      displayLabel: 'BelowThreshold',
      score: 0.49,
      rawEventCount: 1,
      lastInteractedAt: NOW - 3000,
    },
    {
      keyword: 'muteditem',
      displayLabel: 'MutedItem',
      score: 9.0,
      rawEventCount: 5,
      lastInteractedAt: NOW,
      status: 'muted',
    },
  ];

  it('routes Hangul -> ko and English -> en when languageFilter is all, and respects thresholds/muted', () => {
    const specs = selectDynamicQuerySpecs(sampleScores, 10, 'all');
    expect(specs).toEqual([
      {
        keyword: '아이폰18',
        displayLabel: '아이폰18',
        lang: 'ko',
        queryKey: 'ko:아이폰18',
      },
      {
        keyword: 'rust',
        displayLabel: 'Rust',
        lang: 'en',
        queryKey: 'en:rust',
      },
      {
        keyword: 'pinnedlow',
        displayLabel: 'PinnedLow',
        lang: 'en',
        queryKey: 'en:pinnedlow',
      },
    ]);
  });

  it('routes English keywords to ko when languageFilter === ko', () => {
    const specs = selectDynamicQuerySpecs(sampleScores, 10, 'ko');
    expect(specs).toEqual([
      {
        keyword: '아이폰18',
        displayLabel: '아이폰18',
        lang: 'ko',
        queryKey: 'ko:아이폰18',
      },
      {
        keyword: 'rust',
        displayLabel: 'Rust',
        lang: 'ko',
        queryKey: 'ko:rust',
      },
      {
        keyword: 'pinnedlow',
        displayLabel: 'PinnedLow',
        lang: 'ko',
        queryKey: 'ko:pinnedlow',
      },
    ]);
  });

  it('skips Hangul keywords when languageFilter === en', () => {
    const specs = selectDynamicQuerySpecs(sampleScores, 10, 'en');
    expect(specs).toEqual([
      {
        keyword: 'rust',
        displayLabel: 'Rust',
        lang: 'en',
        queryKey: 'en:rust',
      },
      {
        keyword: 'pinnedlow',
        displayLabel: 'PinnedLow',
        lang: 'en',
        queryKey: 'en:pinnedlow',
      },
    ]);
  });

  it('respects maxDynamicKeywords (clamped, default 10) after filtering', () => {
    const manyScores: KeywordScore[] = Array.from({ length: 15 }, (_, idx) => ({
      keyword: `kw-${idx}`,
      displayLabel: `KW-${idx}`,
      score: 15 - idx,
      rawEventCount: 1,
      lastInteractedAt: NOW - idx * 1000,
    }));

    expect(selectDynamicQuerySpecs(manyScores, 10, 'all')).toHaveLength(10);
    expect(selectDynamicQuerySpecs(manyScores, 20, 'all')).toHaveLength(12);
    expect(selectDynamicQuerySpecs(manyScores, 0, 'all')).toHaveLength(1);
    expect(selectDynamicQuerySpecs(manyScores, Number.NaN, 'all')).toHaveLength(10);
  });

  it('includes a pinned keyword even if its score property is below DYNAMIC_QUERY_MIN_SCORE', () => {
    const pinnedBelow: KeywordScore[] = [
      {
        keyword: 'specialpin',
        displayLabel: 'SpecialPin',
        score: 0.2,
        rawEventCount: 1,
        lastInteractedAt: NOW,
        status: 'pinned',
      },
    ];

    expect(selectDynamicQuerySpecs(pinnedBelow, 10, 'all')).toEqual([
      {
        keyword: 'specialpin',
        displayLabel: 'SpecialPin',
        lang: 'en',
        queryKey: 'en:specialpin',
      },
    ]);
  });
});
