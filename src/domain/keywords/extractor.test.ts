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
    expect(stripKoreanSuffix('구글은')).toBe('구글');
    expect(stripKoreanSuffix('한국이')).toBe('한국');
    expect(stripKoreanSuffix('서울로')).toBe('서울');
    expect(stripKoreanSuffix('부산으로')).toBe('부산');
  });

  it('uses single-pass phonology and lexical protection to keep Korean proper nouns intact', () => {
    expect(stripKoreanSuffix('김정은')).toBe('김정은');
    expect(stripKoreanSuffix('김정은이')).toBe('김정은');
    expect(stripKoreanSuffix('김정은은')).toBe('김정은');
    expect(stripKoreanSuffix('김정은의')).toBe('김정은');
    expect(stripKoreanSuffix('비전프로')).toBe('비전프로');
    expect(stripKoreanSuffix('비전프로를')).toBe('비전프로');
    expect(stripKoreanSuffix('한반도')).toBe('한반도');
    expect(stripKoreanSuffix('한반도의')).toBe('한반도');
    expect(stripKoreanSuffix('고속도로')).toBe('고속도로');
    expect(stripKoreanSuffix('고속도로에서')).toBe('고속도로');
    expect(stripKoreanSuffix('고속도로도')).toBe('고속도로');
    expect(stripKoreanSuffix('이승만이')).toBe('이승만');
    expect(stripKoreanSuffix('경기도')).toBe('경기도');
    expect(stripKoreanSuffix('우크라이나')).toBe('우크라이나');
    expect(stripKoreanSuffix('민주주의')).toBe('민주주의');
    expect(stripKoreanSuffix('정상회의')).toBe('정상회의');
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

  it('preserves Korean full names (김정은) and resolves kinship bare given names (주애 -> 김주애)', () => {
    const kws = extractKeywords({
      title: '김정은, 삼지연 스키휴양지 준공식 참석···주애 활강 모습 또 공개',
      summary:
        '김정은 북한 국무위원장이 백두산 인근 삼지연시에 조성된 스키문화휴양지 준공식에 참석해 관광 인프라 확충 성과를 부각했다. 북한 매체들은 김 위원장의 딸 주애가 스키를 타고 슬로프를 활강하는 모습을 담은 단독사진도 재차 공개했다.26일 북한 노동당 기관지',
      maxKeywords: 6,
    });
    const normalized = kws.map(normalizeKeyword);
    expect(normalized).toContain('김정은');
    expect(normalized).toContain('김주애');
    expect(normalized).not.toContain('김정');
    expect(normalized).not.toContain('주애');
    expect(normalized).not.toContain('참석');

    // Headline-only fallback without summary still resolves 김정은 + 주애 -> 김주애
    const headlineOnly = extractKeywords({
      title: '김정은, 삼지연 스키휴양지 준공식 참석···주애 활강 모습 또 공개',
      maxKeywords: 6,
    }).map(normalizeKeyword);
    expect(headlineOnly).toContain('김정은');
    expect(headlineOnly).toContain('김주애');
    expect(headlineOnly).not.toContain('김정');
    expect(headlineOnly).not.toContain('주애');
  });

  it('dynamically protects unknown 3-syllable Korean person names and resolves general kinship names safely', () => {
    const unknownNames = extractKeywords({
      title: '박하은 교수, 양자암호 신기술 발표… 최도만, 공동 연구 성과',
      summary: '박하은 교수팀과 최도만이 참여한 연구진은 차세대 양자암호 프로토콜을 공개했다.',
      maxKeywords: 8,
    }).map(normalizeKeyword);
    expect(unknownNames).toContain('박하은');
    expect(unknownNames).toContain('최도만');
    expect(unknownNames).not.toContain('박하');
    expect(unknownNames).not.toContain('최도');

    // General blood-line kinship resolves surname ("이 회장의 아들 재용이" -> "이재용")
    const kinship = extractKeywords({
      title: '재용 반도체 공장 방문',
      summary: '이 회장의 아들 재용이 평택 반도체 공장을 점검했다.',
      maxKeywords: 6,
    }).map(normalizeKeyword);
    expect(kinship).toContain('이재용');
    expect(kinship).not.toContain('재용');

    // Spouse and non-name nouns after 딸/아들 must NOT be turned into bogus full names
    const safeNegatives = extractKeywords({
      title: '설주 동행 행사 참석… 딸 특혜·아들 결혼 루머 해명',
      summary:
        '김 위원장의 부인 설주가 행사에 동행했다. 박 의원의 딸 특혜 의혹과 이 회장의 아들 결혼 소식은 사실무근이다.',
      maxKeywords: 8,
    }).map(normalizeKeyword);
    expect(safeNegatives).not.toContain('김설주');
    expect(safeNegatives).not.toContain('박특혜');
    expect(safeNegatives).not.toContain('이결혼');
  });
});
