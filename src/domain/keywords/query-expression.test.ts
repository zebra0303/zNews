import { describe, expect, it } from 'vitest';
import { normalizeKeyword } from './normalizer';
import {
  buildExpressionPreviewTokens,
  isKeywordExpression,
  matchesKeywordExpression,
  parseKeywordExpression,
  toGoogleNewsQuery,
  toNaverSearchQueries,
} from './query-expression';

describe('query-expression parser and compatibility', () => {
  it('treats existing plain keywords and special brand tokens as non-expressions', () => {
    const plainCases = [
      '아이폰18',
      '아이폰 18',
      'GPT-5',
      'DeepSeek-R1',
      'Wi-Fi',
      'COVID-19',
      'C++',
      'Disney+',
      'Galaxy S25+',
      'R&D',
      'M&A',
      'AT&T',
      'S&P',
      'AI 반도체',
      '리만 가설',
    ];

    for (const kw of plainCases) {
      const parsed = parseKeywordExpression(kw);
      expect(parsed.isExpression, `expected plain keyword for "${kw}"`).toBe(false);
      expect(parsed.valid, `expected valid plain keyword for "${kw}"`).toBe(true);
      expect(isKeywordExpression(kw)).toBe(false);
    }

    expect(normalizeKeyword('아이폰 18')).toBe('아이폰18');
    expect(normalizeKeyword('GPT-5')).toBe('gpt-5');
    expect(normalizeKeyword('C++')).toBe('c++');
    expect(normalizeKeyword('R&D')).toBe('r&d');
  });

  it('parses and canonicalizes (시안|서안)&중국 -채서안 and equivalent variants identically', () => {
    const variants = [
      '(시안|서안)&중국 -채서안',
      '(시안 | 서안) & 중국 -채서안',
      '(시안|서안) +중국 -채서안',
      '(시안|서안) 중국 -채서안',
      '((시안|서안)&중국) -채서안',
    ];

    const expectedCanonical = '(시안|서안)&중국 -채서안';

    for (const raw of variants) {
      const parsed = parseKeywordExpression(raw);
      expect(parsed.isExpression).toBe(true);
      expect(parsed.valid).toBe(true);
      expect(parsed.canonical).toBe(expectedCanonical);
      expect(normalizeKeyword(raw)).toBe(expectedCanonical);
    }

    // Leading "+" is also accepted
    const leadingPlus = parseKeywordExpression('+중국 (시안|서안) -채서안');
    expect(leadingPlus.valid).toBe(true);
    expect(leadingPlus.isExpression).toBe(true);
  });

  it('supports nested parentheses, infix +, quoted phrases, negated groups, and R&D inside expressions', () => {
    const nested = parseKeywordExpression('((시안&중국)|(도쿄&일본)) -광고');
    expect(nested.valid).toBe(true);
    expect(toGoogleNewsQuery(nested)).toBe('((시안 중국) OR (도쿄 일본)) -광고');
    expect(toNaverSearchQueries(nested)).toEqual(['시안 중국', '도쿄 일본']);

    const negatedGroup = parseKeywordExpression('(시안|서안)&중국 -(채서안|드라마)');
    expect(negatedGroup.valid).toBe(true);
    expect(toGoogleNewsQuery(negatedGroup)).toBe('(시안 OR 서안) 중국 -채서안 -드라마');

    const quoted = parseKeywordExpression('"시안 여행"&중국 -광고');
    expect(quoted.valid).toBe(true);
    expect(toGoogleNewsQuery(quoted)).toBe('"시안 여행" 중국 -광고');

    const infixPlus = parseKeywordExpression('시안+중국 -채서안');
    expect(infixPlus.valid).toBe(true);
    expect(infixPlus.canonical).toBe('시안&중국 -채서안');

    const withBrand = parseKeywordExpression('(R&D)&AI -주가');
    expect(withBrand.valid).toBe(true);
    expect(withBrand.positiveTerms).toEqual(['R&D', 'AI']);
    expect(withBrand.negativeTerms).toEqual(['주가']);
  });

  it('rejects invalid expressions with clear Korean error messages', () => {
    const invalidCases = [
      '-채서안',
      '-(채서안|광고)',
      '()',
      '(시안|서안',
      '시안|서안)',
      '"시안 여행',
      '""',
      '시안|',
      '|서안',
      '&중국',
      '시안 -',
      'a|b|c|d|e|f|g|h|i|j|k|l|m',
      `(${'시안|'.repeat(60)}서안)`,
    ];

    for (const raw of invalidCases) {
      const parsed = parseKeywordExpression(raw);
      expect(parsed.valid, `expected invalid for "${raw}"`).toBe(false);
      expect(parsed.error).toBeTruthy();
    }
  });
});

describe('matchesKeywordExpression', () => {
  it('accurately evaluates (시안|서안)&중국 -채서안 against Korean news articles', () => {
    const expr = '(시안|서안)&중국 -채서안';

    // Matches 시안 + 중국 without 채서안
    expect(
      matchesKeywordExpression(
        { title: '중국 산시성 시안 반도체 공장 증설', summary: '삼성전자 투자 확대' },
        expr
      )
    ).toBe(true);

    // Matches 서안 (in title) + 중국 (in summary) without 채서안
    expect(
      matchesKeywordExpression(
        { title: '천년 고도 서안 성벽 야경 투어 인기', summary: '중국 직항 노선 확대 영향' },
        expr
      )
    ).toBe(true);

    // Excluded because 채서안 appears in title
    expect(
      matchesKeywordExpression(
        { title: '배우 채서안, 중국 시안 영화제 참석', summary: '현지 팬들과 만남' },
        expr
      )
    ).toBe(false);

    // Excluded because 채서안 appears in summary
    expect(
      matchesKeywordExpression(
        { title: '중국 시안에서 열린 문화 행사', summary: '홍보대사 채서안이 무대에 올랐다.' },
        expr
      )
    ).toBe(false);

    // Does NOT match because 중국 is missing (unrelated 시안 = draft/proposal)
    expect(
      matchesKeywordExpression(
        { title: '서울시 신규 로고 디자인 시안 공개', summary: '시민 투표로 최종 선정' },
        expr
      )
    ).toBe(false);
  });

  it('follows standard boolean precedence (& tighter than |) and supports nested groups', () => {
    const expr = '시안&중국 | 도쿄&일본';

    expect(matchesKeywordExpression({ title: '중국 시안 여행 가이드' }, expr)).toBe(true);
    expect(matchesKeywordExpression({ title: '일본 도쿄 신주쿠 개편' }, expr)).toBe(true);
    expect(matchesKeywordExpression({ title: '중국 도쿄 직항 노선' }, expr)).toBe(false);

    const negatedGroup = '(시안|서안)&중국 -(채서안|드라마)';
    expect(matchesKeywordExpression({ title: '중국 시안 역사 드라마 촬영' }, negatedGroup)).toBe(
      false
    );
    expect(matchesKeywordExpression({ title: '중국 시안 반도체 공장' }, negatedGroup)).toBe(true);
  });

  it('applies ASCII word boundaries to short English tokens while matching Korean compounds', () => {
    const expr = 'AI&반도체';

    expect(matchesKeywordExpression({ title: '국내 AI반도체 스타트업 투자 유치' }, expr)).toBe(
      true
    );
    expect(matchesKeywordExpression({ title: '글로벌 AI 반도체 수요 급증' }, expr)).toBe(true);
    // "said" and "train" contain "ai" as substring but must NOT match short ASCII "AI"
    expect(matchesKeywordExpression({ title: 'CEO said 반도체 supply stable' }, expr)).toBe(false);
    expect(matchesKeywordExpression({ title: 'high-speed train 반도체 sensor' }, expr)).toBe(false);
  });
});

describe('query compilers and live preview tokens', () => {
  it('compiles Google News boolean queries and Naver expanded queries', () => {
    expect(toGoogleNewsQuery('(시안|서안)&중국 -채서안')).toBe('(시안 OR 서안) 중국 -채서안');
    expect(toNaverSearchQueries('(시안|서안)&중국 -채서안')).toEqual(['시안 중국', '서안 중국']);
    expect(toNaverSearchQueries('(시안|서안)&(중국|산시) -채서안')).toEqual([
      '시안 중국',
      '시안 산시',
      '서안 중국',
      '서안 산시',
    ]);
    // Respects max query cap
    expect(toNaverSearchQueries('(a|b|c)&(d|e|f)', 4)).toHaveLength(4);
  });

  it('produces readable preview tokens for UI rendering', () => {
    const tokens = buildExpressionPreviewTokens('(시안|서안)&중국 -채서안');
    expect(tokens).toEqual([
      { kind: 'paren', text: '(' },
      { kind: 'term', text: '시안' },
      { kind: 'op', text: '또는' },
      { kind: 'term', text: '서안' },
      { kind: 'paren', text: ')' },
      { kind: 'op', text: '그리고' },
      { kind: 'term', text: '중국' },
      { kind: 'exclude', text: '채서안' },
    ]);
  });
});
