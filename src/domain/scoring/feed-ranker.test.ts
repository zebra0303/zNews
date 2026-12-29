import { describe, expect, it } from 'vitest';
import type { Article, ArticleCategory, ExclusionRule, KeywordScore } from '../types';
import { deduplicateArticles, rankAndBlendArticles } from './feed-ranker';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

function isoHoursAgo(hoursAgo: number): string {
  return new Date(NOW - hoursAgo * 3_600_000).toISOString();
}

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: overrides.id ?? 'art-1',
    title: overrides.title ?? 'Default Tech Article Title',
    summary: overrides.summary ?? 'Short summary.',
    url: overrides.url ?? 'https://example.com/default-1',
    source: overrides.source ?? 'hn',
    sourceLabel: overrides.sourceLabel ?? 'Hacker News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'en',
    publishedAt: overrides.publishedAt ?? isoHoursAgo(1),
    keywords: overrides.keywords ?? ['tech'],
    originKeyword: overrides.originKeyword,
    imageUrl: overrides.imageUrl,
  };
}

function makeScore(
  overrides: Partial<KeywordScore> & Pick<KeywordScore, 'keyword' | 'score'>
): KeywordScore {
  return {
    keyword: overrides.keyword,
    displayLabel: overrides.displayLabel ?? overrides.keyword,
    score: overrides.score,
    rawEventCount: overrides.rawEventCount ?? 1,
    lastInteractedAt: overrides.lastInteractedAt ?? NOW,
    status: overrides.status,
  };
}

describe('deduplicateArticles', () => {
  it('deduplicates by canonicalized URL and merges summary, keywords (max 8), and originKeyword', () => {
    const first = makeArticle({
      id: 'a1',
      url: 'https://Example.com/post/1/?utm_source=hn&b=2&a=1#top',
      title: 'First Title',
      summary: 'Short',
      keywords: ['AI', 'LLM', 'Agents', 'GPU', 'Cloud'],
    });
    const second = makeArticle({
      id: 'a2',
      url: 'https://example.com/post/1?a=1&b=2&fbclid=xyz',
      title: 'Different Title Same Canonical URL',
      summary: 'Much longer and more informative summary from the second feed.',
      keywords: ['ai', 'Transformers', 'Inference', 'CUDA', 'Python', 'Extra'],
      originKeyword: 'AI',
      imageUrl: 'https://cdn.example.com/merged-hero.jpg',
    });

    const result = deduplicateArticles([first, second]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a1');
    expect(result[0].summary).toBe(
      'Much longer and more informative summary from the second feed.'
    );
    expect(result[0].originKeyword).toBe('AI');
    expect(result[0].imageUrl).toBe('https://cdn.example.com/merged-hero.jpg');
    expect(result[0].keywords).toHaveLength(8);
    expect(result[0].keywords).toEqual([
      'AI',
      'LLM',
      'Agents',
      'GPU',
      'Cloud',
      'Transformers',
      'Inference',
      'CUDA',
    ]);
  });

  it('deduplicates by normalized alphanumeric/Hangul title when length >= 8, but skips short titles', () => {
    const ko1 = makeArticle({
      id: 'ko1',
      url: 'https://news.a.com/1',
      title: '아이폰 18 프로 출시 임박!',
      summary: '요약 1',
      keywords: ['아이폰18'],
      originKeyword: '아이폰18',
    });
    const ko2 = makeArticle({
      id: 'ko2',
      url: 'https://news.b.com/99',
      title: '아이폰18 프로 출시 임박',
      summary: '더 긴 상세 요약 문장입니다.',
      keywords: ['애플'],
    });
    const short1 = makeArticle({
      id: 's1',
      url: 'https://news.a.com/short-1',
      title: 'AI News',
    });
    const short2 = makeArticle({
      id: 's2',
      url: 'https://news.b.com/short-2',
      title: 'AI News!',
    });

    const result = deduplicateArticles([ko1, ko2, short1, short2]);
    expect(result.map((a) => a.id)).toEqual(['ko1', 's1', 's2']);
    expect(result[0].summary).toBe('더 긴 상세 요약 문장입니다.');
    expect(result[0].keywords).toEqual(['아이폰18', '애플']);
    expect(result[0].originKeyword).toBe('아이폰18');
  });
});

describe('rankAndBlendArticles', () => {
  it('ranks personalized articles by top-3 keyword interest, freshness, and active origin bonus', () => {
    const scores: KeywordScore[] = [
      makeScore({ keyword: 'ai', score: 2.0 }),
      makeScore({ keyword: 'rust', score: 1.5 }),
      makeScore({ keyword: 'wasm', score: 1.0 }),
      makeScore({ keyword: 'linux', score: 0.5 }),
    ];

    // Matches top 3 (2.0 + 1.5 + 1.0 = 4.5), ignoring 4th (linux 0.5), plus dynamicBonus 0.5
    const rich = makeArticle({
      id: 'rich',
      url: 'https://example.com/rich',
      title: 'Rust AI WASM on Linux Runtime',
      publishedAt: isoHoursAgo(0),
      keywords: ['ai', 'rust', 'wasm', 'linux'],
      originKeyword: 'Rust',
    });
    const singleMatch = makeArticle({
      id: 'single',
      url: 'https://example.com/single',
      title: 'AI Only Article',
      publishedAt: isoHoursAgo(0),
      keywords: ['ai'],
    });
    const noMatch = makeArticle({
      id: 'none',
      url: 'https://example.com/none',
      title: 'Unrelated Gardening Post',
      publishedAt: isoHoursAgo(0),
      keywords: ['gardening'],
    });

    const ranked = rankAndBlendArticles(
      [noMatch, singleMatch, rich],
      scores,
      new Set(['rust']),
      NOW
    );

    expect(ranked.map((a) => a.id)).toEqual(['rich', 'single', 'none']);
    expect(ranked[0].interestScore).toBeCloseTo(4.5, 6);
    expect(ranked[0].freshnessScore).toBeCloseTo(1.0, 6);
    expect(ranked[0].finalScore).toBeCloseTo(Math.log1p(4.5) * 2.0 * 1.0 + 1.0 * 3.5 + 0.4, 6);
    expect(ranked[0].matchedKeywords).toEqual(['ai', 'rust', 'wasm', 'linux']);
  });

  it('places fresh news above stale articles even when stale articles match high-interest keywords', () => {
    const scores: KeywordScore[] = [makeScore({ keyword: 'ai', score: 15.0 })];

    const staleHighInterest = makeArticle({
      id: 'stale-ai',
      url: 'https://example.com/stale-ai',
      title: 'Five Day Old High Interest AI Story',
      publishedAt: isoHoursAgo(120),
      keywords: ['ai'],
    });
    const freshGeneral = makeArticle({
      id: 'fresh-general',
      url: 'https://example.com/fresh-general',
      title: 'Brand New Tech Release Ten Minutes Ago',
      publishedAt: isoHoursAgo(0.2),
      keywords: ['hardware'],
    });
    const freshPersonalized = makeArticle({
      id: 'fresh-ai',
      url: 'https://example.com/fresh-ai',
      title: 'Brand New AI Release Thirty Minutes Ago',
      publishedAt: isoHoursAgo(0.5),
      keywords: ['ai'],
    });

    const ranked = rankAndBlendArticles(
      [staleHighInterest, freshGeneral, freshPersonalized],
      scores,
      new Set(),
      NOW
    );

    expect(ranked.map((a) => a.id)).toEqual(['fresh-ai', 'fresh-general', 'stale-ai']);
  });

  it('preserves mixed-case displayLabel in matchedKeywords instead of normalized keyword', () => {
    const scores: KeywordScore[] = [
      makeScore({ keyword: 'gpt-5', displayLabel: 'GPT-5', score: 2.0 }),
    ];

    const article = makeArticle({
      id: 'gpt5-story',
      url: 'https://example.com/gpt5',
      title: 'OpenAI Releases GPT-5 Preview',
      publishedAt: isoHoursAgo(0),
      keywords: ['gpt-5'],
    });

    const ranked = rankAndBlendArticles([article], scores, new Set(), NOW);

    expect(ranked[0].matchedKeywords).toEqual(['GPT-5']);
  });

  it('uses fallback freshnessScore of 0.2 for invalid publishedAt', () => {
    const article = makeArticle({
      id: 'bad-date',
      publishedAt: 'not-a-valid-date',
      keywords: ['ai'],
    });

    const ranked = rankAndBlendArticles(
      [article],
      [makeScore({ keyword: 'ai', score: 1.0 })],
      new Set(),
      NOW
    );

    expect(ranked[0].freshnessScore).toBeCloseTo(0.2, 6);
    expect(ranked[0].finalScore).toBeCloseTo(
      Math.log1p(1.0) * 2.0 * (0.2 + 0.8 * 0.2) + 0.2 * 3.5,
      6
    );
  });

  it('enforces Top-10 diversity cap of at most 4 articles per normalized originKeyword and preserves overflow order', () => {
    const scores: KeywordScore[] = [
      makeScore({ keyword: '아이폰18', score: 3.0 }),
      makeScore({ keyword: 'gpt-5', score: 2.0 }),
      makeScore({ keyword: 'quantum', score: 1.0 }),
    ];

    const iphoneArticles = Array.from({ length: 7 }, (_, idx) =>
      makeArticle({
        id: `iphone-${idx + 1}`,
        url: `https://example.com/iphone/${idx + 1}`,
        title: `아이폰 18 소식 번호 ${idx + 1}`,
        publishedAt: isoHoursAgo(idx),
        keywords: ['아이폰18'],
        originKeyword: idx % 2 === 0 ? '아이폰18' : '아이폰 18',
      })
    );

    const gptArticles = Array.from({ length: 4 }, (_, idx) =>
      makeArticle({
        id: `gpt-${idx + 1}`,
        url: `https://example.com/gpt/${idx + 1}`,
        title: `GPT-5 Milestone Number ${idx + 1}`,
        publishedAt: isoHoursAgo(idx),
        keywords: ['gpt-5'],
        originKeyword: 'GPT-5',
      })
    );

    const quantumArticles = Array.from({ length: 3 }, (_, idx) =>
      makeArticle({
        id: `quantum-${idx + 1}`,
        url: `https://example.com/quantum/${idx + 1}`,
        title: `Quantum Breakthrough ${idx + 1}`,
        publishedAt: isoHoursAgo(idx),
        keywords: ['quantum'],
        originKeyword: 'quantum',
      })
    );

    const ranked = rankAndBlendArticles(
      [...iphoneArticles, ...gptArticles, ...quantumArticles],
      scores,
      new Set(['아이폰18', 'gpt-5']),
      NOW
    );

    expect(ranked).toHaveLength(14);

    const top10 = ranked.slice(0, 10);
    const top10IphoneCount = top10.filter((a) => a.id.startsWith('iphone-')).length;
    const top10GptCount = top10.filter((a) => a.id.startsWith('gpt-')).length;
    const top10QuantumCount = top10.filter((a) => a.id.startsWith('quantum-')).length;

    expect(top10IphoneCount).toBe(4);
    expect(top10GptCount).toBe(4);
    expect(top10QuantumCount).toBe(2);

    // Overflow contains iphone-5, iphone-6, iphone-7 (higher score) before quantum-3
    const overflow = ranked.slice(10);
    expect(overflow.map((a) => a.id)).toEqual(['iphone-5', 'iphone-6', 'iphone-7', 'quantum-3']);
  });

  it('interleaves categories round-robin sorted by freshness in cold-start mode (no interestScore > 0)', () => {
    const createBucket = (category: ArticleCategory, count: number): Article[] =>
      Array.from({ length: count }, (_, idx) =>
        makeArticle({
          id: `${category}-${idx + 1}`,
          url: `https://example.com/${category}/${idx + 1}`,
          title: `${category} unique story number ${idx + 10}`,
          category,
          // Deliberately pass older first to verify freshness sorting within each bucket
          publishedAt: isoHoursAgo((count - idx) * 2),
          keywords: ['news'],
        })
      );

    const input = [
      ...createBucket('math', 2),
      ...createBucket('sports', 2),
      ...createBucket('economy', 2),
      ...createBucket('general', 2),
      ...createBucket('science', 2),
      ...createBucket('tech', 2),
      ...createBucket('world', 2),
      ...createBucket('culture', 2),
    ];

    const ranked = rankAndBlendArticles(input, [], new Set(), NOW);

    // Freshness-sorted within each category, round-robin order:
    // general, economy, world, tech, culture, sports, science, math
    expect(ranked.map((a) => a.id)).toEqual([
      'general-2',
      'economy-2',
      'world-2',
      'tech-2',
      'culture-2',
      'sports-2',
      'science-2',
      'math-2',
      'general-1',
      'economy-1',
      'world-1',
      'tech-1',
      'culture-1',
      'sports-1',
      'science-1',
      'math-1',
    ]);
  });

  it('applies exclusionCtx filtering and mild negativeAffinity damping during ranking', () => {
    const scores: KeywordScore[] = [makeScore({ keyword: 'ai', score: 2.0 })];
    const exclusionRules: ExclusionRule[] = [
      {
        id: 'rule-1',
        targetKeyword: '애플',
        excludePhrase: '주가',
        createdAt: NOW,
      },
    ];

    const dismissed = makeArticle({
      id: 'dismissed',
      url: 'https://example.com/dismissed',
      title: 'Dismissed AI Article',
      keywords: ['ai'],
    });
    const ruleExcluded = makeArticle({
      id: 'rule-excluded',
      url: 'https://example.com/apple-stock',
      title: '애플 주가 하락',
      keywords: ['애플', 'ai'],
    });
    const negExcluded = makeArticle({
      id: 'neg-excluded',
      url: 'https://example.com/neg-excluded',
      title: 'Pure Crypto News',
      keywords: ['crypto'],
    });
    const mildlyDamped = makeArticle({
      id: 'mildly-damped',
      url: 'https://example.com/damped',
      title: 'AI and Crypto Mixed Coverage',
      publishedAt: isoHoursAgo(0),
      keywords: ['ai', 'mild-neg'],
    });
    const cleanAi = makeArticle({
      id: 'clean-ai',
      url: 'https://example.com/clean',
      title: 'Pure AI Research Progress',
      publishedAt: isoHoursAgo(0),
      keywords: ['ai'],
    });

    const ranked = rankAndBlendArticles(
      [dismissed, ruleExcluded, negExcluded, mildlyDamped, cleanAi],
      scores,
      new Set(),
      NOW,
      {
        exclusionRules,
        dismissedArticleIds: new Set(['dismissed']),
        negativeAffinities: new Map([
          ['crypto', -1.5],
          ['mild-neg', -0.5],
        ]),
      }
    );

    expect(ranked.map((a) => a.id)).toEqual(['clean-ai', 'mildly-damped']);
    expect(ranked[0].interestScore).toBeCloseTo(2.0, 6);
    expect(ranked[1].interestScore).toBeCloseTo(1.5, 6);
  });

  it('matches boolean expression keywords against default feed titles/summaries and enforces exclusions', () => {
    const exprLabel = '(시안|서안)&중국 -채서안';
    const scores: KeywordScore[] = [
      makeScore({ keyword: exprLabel, displayLabel: exprLabel, score: 3.0 }),
    ];

    const matchedXian = makeArticle({
      id: 'xian-china',
      url: 'https://example.com/xian-china',
      title: '중국 산시성 시안 반도체 공장 투자 확대',
      summary: '현지 공장 증설 소식',
      publishedAt: isoHoursAgo(1),
      keywords: ['반도체'],
    });
    const matchedSeoan = makeArticle({
      id: 'seoan-china',
      url: 'https://example.com/seoan-china',
      title: '역사 도시 서안 관광 특집',
      summary: '중국 여행 수요 증가',
      publishedAt: isoHoursAgo(1),
      keywords: ['여행'],
    });
    const excludedActor = makeArticle({
      id: 'actor-excluded',
      url: 'https://example.com/actor',
      title: '배우 채서안, 중국 시안 방문',
      summary: '현지 일정 소화',
      publishedAt: isoHoursAgo(0.5),
      keywords: ['연예'],
      originKeyword: exprLabel,
    });
    const missingChina = makeArticle({
      id: 'draft-only',
      url: 'https://example.com/draft',
      title: '서울시 신규 정책 시안 발표',
      summary: '시민 의견 수렴 예정',
      publishedAt: isoHoursAgo(0.5),
      keywords: ['정책'],
    });

    const ranked = rankAndBlendArticles(
      [missingChina, excludedActor, matchedSeoan, matchedXian],
      scores,
      new Set([exprLabel]),
      NOW
    );

    const byId = new Map(ranked.map((a) => [a.id, a]));
    expect(byId.get('xian-china')?.matchedKeywords).toEqual([exprLabel]);
    expect(byId.get('xian-china')?.interestScore).toBeCloseTo(3.0, 6);
    expect(byId.get('seoan-china')?.matchedKeywords).toEqual([exprLabel]);
    expect(byId.get('seoan-china')?.interestScore).toBeCloseTo(3.0, 6);
    expect(byId.get('actor-excluded')?.matchedKeywords).toEqual([]);
    expect(byId.get('actor-excluded')?.interestScore).toBe(0);
    expect(byId.get('draft-only')?.matchedKeywords).toEqual([]);
    expect(byId.get('draft-only')?.interestScore).toBe(0);
  });
});
