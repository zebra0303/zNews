import { describe, expect, it } from 'vitest';
import { extractKeywords } from './extractor';
import {
  containsHangul,
  normalizeKeyword,
  stripHtmlAndDecode,
  stripKoreanSuffix,
  stripPublisherSuffix,
} from './normalizer';

describe('keyword normalizer', () => {
  it('detects Hangul characters', () => {
    expect(containsHangul('아이폰18')).toBe(true);
    expect(containsHangul('GPT-5')).toBe(false);
    expect(containsHangul('OpenAI 한글')).toBe(true);
  });

  it('strips HTML tags, decodes named/numeric/hex entities, strips URLs, and collapses whitespace', () => {
    expect(
      stripHtmlAndDecode(
        '<p>OpenAI &amp; Anthropic &quot;benchmark&quot; &#39;GPT-5&apos; &lt;2026&gt;&nbsp;https://example.com/a?b=1   &#8212; &#x41;&#x42;</p>'
      )
    ).toBe('OpenAI & Anthropic "benchmark" \'GPT-5\' <2026> — AB');
  });

  it('strips Google News publisher suffixes from titles', () => {
    expect(stripPublisherSuffix('애플 아이폰18 카메라 유출 - 조선일보')).toEqual({
      cleanTitle: '애플 아이폰18 카메라 유출',
      publisher: '조선일보',
    });
    expect(stripPublisherSuffix('OpenAI launches GPT-5 preview - The Verge')).toEqual({
      cleanTitle: 'OpenAI launches GPT-5 preview',
      publisher: 'The Verge',
    });
    expect(stripPublisherSuffix('AI chip race heats up | TechCrunch')).toEqual({
      cleanTitle: 'AI chip race heats up',
      publisher: 'TechCrunch',
    });
    expect(stripPublisherSuffix('GPT-5 benchmarks explained')).toEqual({
      cleanTitle: 'GPT-5 benchmarks explained',
    });
    // Preserves short heads (< 6 chars) or overly long tails (> 5 words)
    expect(stripPublisherSuffix('Short - 조선일보')).toEqual({
      cleanTitle: 'Short - 조선일보',
    });
    expect(stripPublisherSuffix('OpenAI launches preview - one two three four five six')).toEqual({
      cleanTitle: 'OpenAI launches preview - one two three four five six',
    });
  });

  it('normalizes Korean-number spacing, possessives, and ASCII casing', () => {
    expect(normalizeKeyword('아이폰 18')).toBe('아이폰18');
    expect(normalizeKeyword('갤럭시 S26')).toBe('갤럭시s26');
    expect(normalizeKeyword("OpenAI's")).toBe('openai');
    expect(normalizeKeyword('Apple’s')).toBe('apple');
    expect(normalizeKeyword('GPT-5')).toBe('gpt-5');
    expect(normalizeKeyword('  Quantum   Computing ')).toBe('quantum computing');
  });

  it('strips Korean particles while protecting short stems', () => {
    expect(stripKoreanSuffix('아이폰18이')).toBe('아이폰18');
    expect(stripKoreanSuffix('양자컴퓨터를')).toBe('양자컴퓨터');
    expect(stripKoreanSuffix('엔비디아에서')).toBe('엔비디아');
    expect(stripKoreanSuffix('수학의')).toBe('수학');
    expect(stripKoreanSuffix('과학')).toBe('과학');
    expect(stripKoreanSuffix('이로')).toBe('이로');
  });
});

describe('extractKeywords', () => {
  it('extracts Korean alphanumeric compounds and merges spaced Korean+number tokens', () => {
    const kws = extractKeywords({
      title: '애플 아이폰 18 프로에 차세대 칩 탑재 - 전자신문',
      summary: '아이폰18이 TSMC 2나노 공정으로 생산되며 배터리 효율이 개선된다.',
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized).toContain('아이폰18');
    expect(normalized).toContain('애플');
    expect(normalized).toContain('tsmc');
    expect(normalized).not.toContain('전자신문');
  });

  it('preserves English versioned tech tokens and technical bigrams', () => {
    const kws = extractKeywords({
      title: 'OpenAI benchmarks GPT-5 against Llama-3.3 in Quantum Computing tasks',
      summary:
        'New C++ kernels and Node.js bindings accelerate neural network inference for GPT-5 and C#.',
      maxKeywords: 10,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized).toContain('gpt-5');
    expect(normalized).toContain('llama-3.3');
    expect(normalized).toContain('openai');
    expect(normalized).toContain('quantum computing');
    expect(normalized).toContain('c++');
    expect(normalized).toContain('c#');
    expect(normalized).toContain('node.js');
    expect(kws).toContain('GPT-5');
    expect(kws).toContain('Quantum Computing');
  });

  it('filters stopwords, pure numbers, and limits output to maxKeywords', () => {
    const kws = extractKeywords({
      title: 'Show HN: How the new 2026 study says Rust compiler works',
      summary: 'A report about the Rust compiler and LLVM optimization passes in 2026.',
      maxKeywords: 4,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(kws.length).toBeLessThanOrEqual(4);
    expect(normalized).toContain('rust');
    expect(normalized).toContain('compiler');
    expect(normalized).not.toContain('2026');
    expect(normalized).not.toContain('show');
    expect(normalized).not.toContain('hn');
    expect(normalized).not.toContain('the');
    expect(normalized).not.toContain('new');
  });

  it('prioritizes title keywords over summary-only keywords', () => {
    const kws = extractKeywords({
      title: 'Riemann Hypothesis breakthrough',
      summary:
        'Mathematicians discuss prime gaps, zeta zeros, elliptic curves, modular forms, and topology.',
      maxKeywords: 3,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized[0]).toBe('riemann hypothesis');
  });

  it('extracts TitleCase bigrams following a capitalized stopword', () => {
    const kws = extractKeywords({
      title: 'How DeepSeek R1 works',
    });
    expect(kws).toContain('DeepSeek R1');
    expect(kws.map(normalizeKeyword)).toContain('deepseek r1');
  });

  it('rejects Korean numeric counters, fractions, and conjugated verbs/exclamations while keeping domain entities', () => {
    const kws = extractKeywords({
      title:
        '엔비디아 3분의 1 가격이라니… 아마존 트레이니엄·구글 TPU로 자체 AI칩 전쟁 시작됐다 - 매일경제',
      summary:
        'AI 칩 수출 규제와 AI 에이전트 확산 속에서 빅테크들이 엔비디아 의존도를 낮추고 자체 AI칩 도입을 가속하고 있다.',
      maxKeywords: 6,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized).toContain('엔비디아');
    expect(normalized).toContain('트레이니엄');
    expect(normalized).toContain('구글 tpu');
    expect(normalized.some((k) => k.includes('ai칩') || k.includes('ai 칩'))).toBe(true);
    expect(normalized).not.toContain('3분');
    expect(normalized).not.toContain('분의1');
    expect(normalized).not.toContain('분의 1');
    expect(normalized).not.toContain('가격이라니');
    expect(normalized).not.toContain('가격');
    expect(normalized).not.toContain('시작됐다');
    expect(normalized).not.toContain('시작');
    expect(normalized).not.toContain('전쟁');
  });

  it('rejects Korean unit/counter tokens and verb predicates in general headlines', () => {
    const kws = extractKeywords({
      title: '삼성전자 HBM4 10배 성능 기록한 267년만의 혁신… 50억원 투자 밝혔다',
      summary: 'TSMC와 경쟁이 커졌다며 3개월 만에 1위 탈환에 나섰다.',
      maxKeywords: 6,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized).toContain('삼성전자');
    expect(normalized).toContain('hbm4');
    expect(normalized).toContain('tsmc');
    expect(normalized).not.toContain('10배');
    expect(normalized).not.toContain('267년');
    expect(normalized).not.toContain('267년만');
    expect(normalized).not.toContain('50억');
    expect(normalized).not.toContain('50억원');
    expect(normalized).not.toContain('3개월');
    expect(normalized).not.toContain('1위');
    expect(normalized).not.toContain('기록한');
    expect(normalized).not.toContain('커졌다');
    expect(normalized).not.toContain('나섰다');
  });

  it('rejects Korean mimetic adverbs, dialogue quote verbs, and media tags while extracting core topic nouns', () => {
    const kws = extractKeywords({
      title:
        '[영상]“내가 기어가서라도 꼭 구해 줄게요”…좁은 동굴서 ‘엉금엉금’ 사람처럼 온몸 던지는 구조 로봇 나왔다 - 경향신문',
      maxKeywords: 6,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized.some((k) => k.includes('로봇'))).toBe(true);
    expect(normalized).toContain('구조 로봇');
    expect(normalized).toContain('동굴');
    expect(normalized).not.toContain('엉금엉금');
    expect(normalized).not.toContain('기어가서');
    expect(normalized).not.toContain('기어가서라도');
    expect(normalized).not.toContain('줄게요');
    expect(normalized).not.toContain('구해');
    expect(normalized).not.toContain('던지는');
    expect(normalized).not.toContain('좁은');
    expect(normalized).not.toContain('온몸');
    expect(normalized).not.toContain('영상');
    expect(normalized).not.toContain('내가');
  });
});
