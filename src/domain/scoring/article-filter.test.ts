import { describe, expect, it } from 'vitest';
import type { Article, ExclusionRule, KeywordScore } from '../types';
import {
  NEGATIVE_INTEREST_EXCLUDE_THRESHOLD,
  type ArticleExclusionContext,
  evaluateArticleExclusion,
  filterExcludedArticles,
} from './article-filter';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: overrides.id ?? 'art-1',
    title: overrides.title ?? 'Default Tech Article Title',
    summary: overrides.summary ?? 'Summary about software engineering and systems.',
    url: overrides.url ?? 'https://example.com/article-1',
    source: overrides.source ?? 'hn',
    sourceLabel: overrides.sourceLabel ?? 'Hacker News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'en',
    publishedAt: overrides.publishedAt ?? new Date(NOW).toISOString(),
    keywords: overrides.keywords ?? ['software', 'systems'],
    originKeyword: overrides.originKeyword,
  };
}

function makeContext(overrides: Partial<ArticleExclusionContext> = {}): ArticleExclusionContext {
  return {
    exclusionRules: overrides.exclusionRules ?? [],
    dismissedArticleIds: overrides.dismissedArticleIds ?? new Set<string>(),
    negativeAffinities: overrides.negativeAffinities ?? new Map<string, number>(),
    activeScores: overrides.activeScores ?? [],
  };
}

function makeRule(
  overrides: Partial<ExclusionRule> & Pick<ExclusionRule, 'id' | 'excludePhrase'>
): ExclusionRule {
  return {
    id: overrides.id,
    excludePhrase: overrides.excludePhrase,
    targetKeyword: overrides.targetKeyword,
    targetDisplayLabel: overrides.targetDisplayLabel,
    createdAt: overrides.createdAt ?? NOW,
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

describe('article-filter', () => {
  it('exports NEGATIVE_INTEREST_EXCLUDE_THRESHOLD as -0.75', () => {
    expect(NEGATIVE_INTEREST_EXCLUDE_THRESHOLD).toBe(-0.75);
  });

  it('excludes articles whose ID is in dismissedArticleIds with reason "dismissed"', () => {
    const article = makeArticle({ id: 'art-dismissed' });
    const ctx = makeContext({
      dismissedArticleIds: new Set(['art-dismissed']),
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({
      excluded: true,
      reason: 'dismissed',
    });
  });

  it('excludes global phrase matches case-insensitively and across collapsed whitespace', () => {
    const article = makeArticle({
      title: '특별 할인 [광고] 지금 확인하세요',
      summary: '오늘만 제공되는 혜택입니다.',
    });
    const ctx = makeContext({
      exclusionRules: [
        makeRule({ id: 'rule-ad', excludePhrase: '  광고  ' }),
      ],
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({
      excluded: true,
      reason: 'global_phrase',
      matchedRuleId: 'rule-ad',
    });
  });

  it('ignores exclusion rules with empty or whitespace-only excludePhrase', () => {
    const article = makeArticle({ title: 'Clean Article' });
    const ctx = makeContext({
      exclusionRules: [
        makeRule({ id: 'rule-empty', excludePhrase: '   ' }),
      ],
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({ excluded: false });
  });

  it('applies conditional keyword_phrase rule only when both targetKeyword and excludePhrase match', () => {
    const ctx = makeContext({
      exclusionRules: [
        makeRule({
          id: 'rule-apple-stock',
          targetKeyword: '애플',
          targetDisplayLabel: '애플',
          excludePhrase: '주가',
        }),
      ],
    });

    const appleStock = makeArticle({
      id: 'apple-stock',
      title: '애플 주가 급락, 실적 우려 커져',
      summary: '시장 반응 요약',
      language: 'ko',
      keywords: ['애플', '주가'],
    });
    expect(evaluateArticleExclusion(appleStock, ctx)).toEqual({
      excluded: true,
      reason: 'keyword_phrase',
      matchedRuleId: 'rule-apple-stock',
    });

    const appleChip = makeArticle({
      id: 'apple-chip',
      title: '애플 M5 칩 공개, AI 연산 성능 대폭 향상',
      summary: '새로운 실리콘 아키텍처 발표',
      language: 'ko',
      keywords: ['애플', 'M5'],
    });
    expect(evaluateArticleExclusion(appleChip, ctx)).toEqual({ excluded: false });

    const nvidiaStock = makeArticle({
      id: 'nvidia-stock',
      title: '엔비디아 주가 급등, 데이터센터 수요 지속',
      summary: 'AI GPU 판매 호조',
      language: 'ko',
      keywords: ['엔비디아', '주가'],
    });
    expect(evaluateArticleExclusion(nvidiaStock, ctx)).toEqual({ excluded: false });
  });

  it('matches Korean-number spacing variants between article text and rule targetKeyword', () => {
    const ctx = makeContext({
      exclusionRules: [
        makeRule({
          id: 'rule-iphone18-rumor',
          targetKeyword: '아이폰18',
          targetDisplayLabel: '아이폰18',
          excludePhrase: '루머',
        }),
      ],
    });

    // Article title has "아이폰 18" with a space, and keywords don't contain "아이폰18"
    const spacedArticle = makeArticle({
      id: 'iphone-spaced',
      title: '아이폰 18 디자인 유출 루머 확산',
      summary: '출시 전 소문 정리',
      language: 'ko',
      keywords: ['스마트폰'],
    });

    expect(evaluateArticleExclusion(spacedArticle, ctx)).toEqual({
      excluded: true,
      reason: 'keyword_phrase',
      matchedRuleId: 'rule-iphone18-rumor',
    });
  });

  it('matches rule targetKeyword via originKeyword as well as keywords and text', () => {
    const ctx = makeContext({
      exclusionRules: [
        makeRule({
          id: 'rule-origin',
          targetKeyword: 'GPT-5',
          excludePhrase: 'rumor',
        }),
      ],
    });

    const article = makeArticle({
      title: 'Next-gen model release rumor circulates',
      summary: 'Unconfirmed report',
      keywords: ['ai'],
      originKeyword: 'GPT-5',
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({
      excluded: true,
      reason: 'keyword_phrase',
      matchedRuleId: 'rule-origin',
    });
  });

  it('excludes articles with net negative affinity strictly below -0.75', () => {
    const article = makeArticle({
      id: 'neg-1',
      keywords: ['crypto', 'blockchain'],
    });
    const ctx = makeContext({
      negativeAffinities: new Map([
        ['crypto', -1.5],
      ]),
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({
      excluded: true,
      reason: 'negative_interest',
    });
  });

  it('keeps articles when net affinity is at or above -0.75 (positive affinity offsets dislike)', () => {
    const article = makeArticle({
      id: 'mixed-1',
      keywords: ['ai', 'crypto'],
    });
    const ctx = makeContext({
      activeScores: [makeScore({ keyword: 'ai', score: 1.0 })],
      negativeAffinities: new Map([['crypto', -1.5]]),
    });

    // netAffinity = 1.0 + (-1.5) = -0.5 >= -0.75
    expect(evaluateArticleExclusion(article, ctx)).toEqual({ excluded: false });

    const borderline = makeArticle({
      id: 'borderline',
      keywords: ['crypto'],
    });
    const borderlineCtx = makeContext({
      negativeAffinities: new Map([['crypto', -0.75]]),
    });
    expect(evaluateArticleExclusion(borderline, borderlineCtx)).toEqual({ excluded: false });
  });

  it('never excludes for negative_interest when any matched keyword is pinned', () => {
    const article = makeArticle({
      id: 'pinned-immune',
      keywords: ['rust', 'crypto'],
    });
    const ctx = makeContext({
      activeScores: [
        makeScore({ keyword: 'rust', score: 2.0, status: 'pinned' }),
      ],
      negativeAffinities: new Map([
        ['crypto', -3.0],
      ]),
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({ excluded: false });
  });

  it('still allows dismissed and explicit phrase rules to exclude an article with a pinned keyword', () => {
    const article = makeArticle({
      id: 'pinned-explicit',
      title: 'Rust [광고] 특집',
      keywords: ['rust'],
    });
    const ctx = makeContext({
      activeScores: [makeScore({ keyword: 'rust', score: 2.0, status: 'pinned' })],
      exclusionRules: [makeRule({ id: 'rule-ad', excludePhrase: '광고' })],
    });

    expect(evaluateArticleExclusion(article, ctx)).toEqual({
      excluded: true,
      reason: 'global_phrase',
      matchedRuleId: 'rule-ad',
    });
  });

  it('filterExcludedArticles preserves non-excluded articles in order', () => {
    const a1 = makeArticle({ id: 'keep-1', title: 'Keep One', keywords: ['ai'] });
    const a2 = makeArticle({ id: 'drop-dismissed', title: 'Dismissed', keywords: ['ai'] });
    const a3 = makeArticle({ id: 'drop-neg', title: 'Crypto Crash', keywords: ['crypto'] });
    const a4 = makeArticle({ id: 'keep-2', title: 'Keep Two', keywords: ['rust'] });

    const ctx = makeContext({
      dismissedArticleIds: new Set(['drop-dismissed']),
      negativeAffinities: new Map([['crypto', -1.5]]),
    });

    expect(filterExcludedArticles([a1, a2, a3, a4], ctx).map((a) => a.id)).toEqual([
      'keep-1',
      'keep-2',
    ]);
  });
});
