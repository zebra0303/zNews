import {
  DOMAIN_BIGRAMS,
  DOMAIN_PRIORITY_TERMS,
  ENGLISH_STOPWORDS,
  KOREAN_DOMAIN_PHRASES,
  KOREAN_NON_MODEL_PREFIXES,
  KOREAN_STOPWORDS,
} from './stopwords';
import {
  containsHangul,
  isKoreanOnomatopoeia,
  isKoreanPredicate,
  isNoiseKoreanToken,
  normalizeKeyword,
  stripHeadlineTags,
  stripHtmlAndDecode,
  stripKoreanSuffix,
  stripPublisherSuffix,
} from './normalizer';

interface WeightedCandidate {
  key: string;
  displayLabel: string;
  weight: number;
  isCompound: boolean;
  coveredUnigrams: string[];
}

interface TextSpan {
  start: number;
  end: number;
}

interface ArticleKoreanContext {
  protectedNames: Set<string>;
  aliasMap: Map<string, string>;
}

const KOREAN_SURNAME_CLASS =
  '[김이박최정강조윤장임한오서신권황안송전홍류유고문양손배백허남심노하곽성차주우구라민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용]';

const KOREAN_PERSON_TITLE_GROUP =
  '(?:국무위원장|위원장|대통령|전\\s*대통령|부통령|총리|부총리|장관|차관|의원|대표|공동대표|원내대표|회장|부회장|사장|부사장|전무|상무|이사장|이사|감독|코치|선수|배우|가수|교수|박사|변호사|검사|판사|시장|도지사|지사|구청장|군수|총재|원장|청장|비서실장|실장|국장|과장|특사|대사|대변인|총장|사령관|작가|앵커|관장|아나운서|기자|씨)';

const KOREAN_PERSON_ROLE_REGEX = new RegExp(
  `(?<![가-힣])(${KOREAN_SURNAME_CLASS}[가-힣]{2})\\s+(?:(?:북한|한국|미국|중국|일본|러시아|전|현|신임)\\s+)?${KOREAN_PERSON_TITLE_GROUP}(?=$|[\\s,.;:!?()[\\]"'·…“”‘’은는이가을를의에로와과도만서])`,
  'g'
);

// Matches blood-line kinship mentions where Korean journalism omits the relative's surname
// (e.g., "김 위원장의 딸 주애가", "이 회장의 아들 재용이").
// Intentionally excludes spouse terms (부인/아내/남편) since Korean spouses keep separate surnames.
const KOREAN_KINSHIP_ALIAS_REGEX = new RegExp(
  `(?<![가-힣])(${KOREAN_SURNAME_CLASS})(?:[가-힣]{1,2}(?:\\s+(?:(?:북한|한국|미국|중국|일본|전|현)\\s+)?${KOREAN_PERSON_TITLE_GROUP})?|\\s+(?:(?:북한|한국|미국|중국|일본|전|현)\\s+)?${KOREAN_PERSON_TITLE_GROUP})(?:의)?\\s+(?:외동딸|막내딸|막내아들|장남|차남|장녀|차녀|딸|아들|여동생|남동생|동생|형|오빠|누나|언니|손자|손녀)\\s+([가-힣]{2,4})(?=$|[\\s,.;:!?()[\\]"'·…“”‘’])`,
  'g'
);

const KOREAN_FOUR_PLUS_HANGUL_REGEX = /[가-힣]{4,}/g;
const KOREAN_THREE_CHAR_HANGUL_REGEX = /(?<![가-힣])[가-힣]{3}(?![가-힣])/g;
const KOREAN_SINGLE_PARTICLE_ENDINGS = new Set([
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '의',
  '에',
  '로',
  '와',
  '과',
  '도',
  '만',
  '서',
]);

// Common 2-syllable nouns that can follow "딸/아들/동생" without being a personal given name.
const NON_GIVEN_NAME_NOUNS = new Set([
  '결혼',
  '출산',
  '입대',
  '응원',
  '사망',
  '별세',
  '체포',
  '구속',
  '기소',
  '사고',
  '사건',
  '이름',
  '나이',
  '학력',
  '특혜',
  '의혹',
  '채용',
  '취업',
  '진학',
  '입학',
  '졸업',
  '유학',
  '부부',
  '자녀',
  '가족',
  '일가',
  '부친',
  '모친',
  '부모',
  '형제',
  '자매',
  '남매',
  '모녀',
  '부녀',
  '부자',
  '모자',
  '둘째',
  '셋째',
  '막내',
  '하나',
  '활동',
  '행보',
  '소식',
  '근황',
  '발언',
  '출연',
  '데뷔',
  '복귀',
  '은퇴',
  '모습',
  '사진',
  '영상',
  '문제',
  '논란',
  '관련',
  '등장',
  '공개',
]);

// Headline-only fallback for well-known public family pairs when summary is absent.
const CONTEXTUAL_PERSON_ALIASES: ReadonlyArray<{
  anchor: string;
  alias: string;
  fullName: string;
}> = [
  { anchor: '김정은', alias: '주애', fullName: '김주애' },
  { anchor: '김정은', alias: '여정', fullName: '김여정' },
];

const SPECIAL_TECH_TOKEN_REGEX =
  /\b(?:[A-Za-z]{1,2}\+\+|[A-Za-z]#|[A-Za-z][A-Za-z0-9]+(?:\.[A-Za-z0-9]+)+|[A-Za-z]+-\d+(?:\.\d+)*[A-Za-z]?)(?=$|[\s,.;:!?()[\]"'가-힣])/g;

// Only match Korean model/version compounds when the version token is NOT immediately
// followed by a Korean counter/unit (e.g., reject "엔비디아 3분의", "기록한 267년", "삼성 10배").
const KOREAN_MODEL_COMPOUND_REGEX =
  /([가-힣]{2,})\s+([A-Za-z]?\d{1,3}[A-Za-z]?)(?=$|[\s,.;:!?()[\]"'·…“”‘’]|(?:은|는|이|가|을|를|의|에|로|와|과|도|만)(?:$|[\s,.;:!?()[\]"'·…“”‘’]))/g;

// Korean + English acronym/tech token compounds such as "구글 TPU", "삼성 HBM", "엔비디아 GPU"
const KOREAN_ENGLISH_COMPOUND_REGEX =
  /([가-힣]{2,6})\s+([A-Z]{2,6}\d?[A-Za-z]?)(?=$|[\s,.;:!?()[\]"'·…“”‘’가-힣])/g;

// Korean noun + tech head noun compounds such as "구조 로봇", "탐사 드론", "고체 배터리", "양자 센서"
const KOREAN_TECH_HEAD_COMPOUND_REGEX =
  /([가-힣]{2,5})\s+(로봇|드론|센서|배터리|원자로|위성|망원경|반도체|알고리즘|엔진|모델|칩셋|프로세서|네트워크|컴퓨터)(?=$|[\s,.;:!?()[\]"'·…“”‘’]|(?:은|는|이|가|을|를|의|에|로|와|과|도|만|서)(?:$|[\s,.;:!?()[\]"'·…“”‘’]))/g;

// Long conversational quote spans in Korean headlines (e.g. “내가 기어가서라도 꼭 구해 줄게요”)
const DIALOGUE_QUOTE_SPAN_REGEX = /[“"][^“”"]{8,}[”"]/g;

const ENGLISH_PROPER_BIGRAM_REGEX = /\b([A-Z][a-zA-Z0-9]{1,20})(?=\s+([A-Z][a-zA-Z0-9]{1,20})\b)/g;

const ADJACENT_ENGLISH_BIGRAM_REGEX = /\b([A-Za-z]+)(?=\s+([A-Za-z]+)\b)/g;

const GENERAL_TOKEN_REGEX = /[가-힣A-Za-z0-9][가-힣A-Za-z0-9.+#-]*/g;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const KOREAN_DOMAIN_PHRASE_PATTERNS = KOREAN_DOMAIN_PHRASES.map((phrase) => ({
  phrase,
  normalized: normalizeKeyword(phrase),
  regex: new RegExp(escapeRegex(phrase), 'gi'),
}));

function isValidSingleToken(token: string, normalized: string): boolean {
  if (!normalized || normalized.length < 2) return false;
  if (/^\d+(?:\.\d+)*$/.test(normalized)) return false;
  if (isNoiseKoreanToken(token) || isNoiseKoreanToken(normalized)) return false;
  if (containsHangul(normalized)) {
    return !KOREAN_STOPWORDS.has(normalized);
  }
  if (ENGLISH_STOPWORDS.has(normalized)) return false;
  if (/^[^a-z0-9가-힣]+$/i.test(token)) return false;
  return true;
}

function preferDisplayLabel(existing: string, incoming: string): string {
  const existingHasUpper = /[A-Z]/.test(existing);
  const incomingHasUpper = /[A-Z]/.test(incoming);
  if (!existingHasUpper && incomingHasUpper) return incoming;
  return existing;
}

function getDomainBoost(normalizedKey: string): number {
  if (DOMAIN_PRIORITY_TERMS.has(normalizedKey)) return 1.2;
  // Also boost versioned derivatives of priority terms (e.g. "아이폰18", "트레이니엄2", "hbm4")
  const base = normalizedKey.replace(/[0-9]+(?:[a-z]+)?$/i, '').trim();
  if (base.length >= 2 && DOMAIN_PRIORITY_TERMS.has(base)) return 1.0;
  return 0;
}

function addCandidate(
  map: Map<string, WeightedCandidate>,
  rawDisplay: string,
  weight: number,
  isCompound: boolean,
  coveredUnigrams: string[] = []
): void {
  const key = normalizeKeyword(rawDisplay);
  if (!key || key.length < 2) return;
  const domainBoost = getDomainBoost(key);
  const existing = map.get(key);
  if (existing) {
    existing.weight += weight;
    existing.displayLabel = preferDisplayLabel(existing.displayLabel, rawDisplay);
    existing.isCompound = existing.isCompound || isCompound;
    return;
  }
  map.set(key, {
    key,
    displayLabel: rawDisplay.trim(),
    weight: weight + domainBoost,
    isCompound,
    coveredUnigrams,
  });
}

function isWithinSpans(start: number, end: number, spans: TextSpan[]): boolean {
  return spans.some((span) => start >= span.start && end <= span.end);
}

function buildArticleKoreanContext(rawFullText: string): ArticleKoreanContext {
  const protectedNames = new Set<string>();
  const aliasMap = new Map<string, string>();
  const fullText = stripHeadlineTags(stripHtmlAndDecode(rawFullText));
  if (!containsHangul(fullText)) {
    return { protectedNames, aliasMap };
  }

  // 1. Protect 3-syllable Korean personal names immediately followed by a role/title
  //    (e.g., "김정은 북한 국무위원장", "박하은 교수") so final syllables like 은/이/서/만/도 aren't stripped.
  for (const match of fullText.matchAll(KOREAN_PERSON_ROLE_REGEX)) {
    const name = match[1];
    if (name && !KOREAN_STOPWORDS.has(name) && !isNoiseKoreanToken(name)) {
      protectedNames.add(name);
    }
  }

  // 2. Self-evidence within the same article:
  //    (a) If a 3-char token appears bare ("최도만") AND also with a 1-char particle ("최도만이"),
  //        protect the 3-char stem so 2-char stacked suffix rules ("만이") won't slice it to "최도".
  //    (b) If a 4+ Hangul token strips via single-pass particle removal to a 3+ syllable stem
  //        (e.g., "박하은이" -> "박하은"), protect that stem for bare occurrences elsewhere.
  const bareThreeCharTokens = new Set<string>();
  for (const match of fullText.matchAll(KOREAN_THREE_CHAR_HANGUL_REGEX)) {
    const token = match[0];
    if (!KOREAN_STOPWORDS.has(token) && !isNoiseKoreanToken(token)) {
      bareThreeCharTokens.add(token);
    }
  }

  for (const match of fullText.matchAll(KOREAN_FOUR_PLUS_HANGUL_REGEX)) {
    const token = match[0];
    if (isNoiseKoreanToken(token)) continue;
    if (token.length === 4) {
      const lastChar = token[3];
      const stem3 = token.slice(0, 3);
      if (KOREAN_SINGLE_PARTICLE_ENDINGS.has(lastChar) && bareThreeCharTokens.has(stem3)) {
        protectedNames.add(stem3);
        continue;
      }
    }
    const stem = stripKoreanSuffix(token, protectedNames);
    if (stem !== token && stem.length >= 3 && !isNoiseKoreanToken(stem)) {
      protectedNames.add(stem);
    }
  }

  // 3. Resolve blood-line kinship bare given names back to full names with surname
  //    (e.g., "김 위원장의 딸 주애가" -> "주애" => "김주애").
  for (const match of fullText.matchAll(KOREAN_KINSHIP_ALIAS_REGEX)) {
    const surname = match[1];
    const rawGiven = match[2];
    if (!surname || !rawGiven || isNoiseKoreanToken(rawGiven)) continue;
    const strippedGiven = stripKoreanSuffix(rawGiven);
    if (
      strippedGiven.length === 2 &&
      !KOREAN_STOPWORDS.has(strippedGiven) &&
      !NON_GIVEN_NAME_NOUNS.has(strippedGiven) &&
      !isNoiseKoreanToken(strippedGiven)
    ) {
      const fullName = `${surname}${strippedGiven}`;
      aliasMap.set(strippedGiven, fullName);
      protectedNames.add(fullName);
    }
  }

  // 4. Headline-only fallback for well-known public family pairs when no kinship clause is present.
  for (const entry of CONTEXTUAL_PERSON_ALIASES) {
    if (fullText.includes(entry.anchor) && !aliasMap.has(entry.alias)) {
      aliasMap.set(entry.alias, entry.fullName);
      protectedNames.add(entry.fullName);
    }
  }

  return { protectedNames, aliasMap };
}

function collectFromSegment(
  rawText: string,
  baseWeight: number,
  map: Map<string, WeightedCandidate>,
  context: ArticleKoreanContext
): void {
  const text = stripHeadlineTags(stripHtmlAndDecode(rawText));
  if (!text) return;

  // Identify long dialogue quote spans (e.g., “내가 기어가서라도 꼭 구해 줄게요”) so non-domain quote words are demoted
  const dialogueQuoteSpans: TextSpan[] = [];
  for (const qMatch of text.matchAll(DIALOGUE_QUOTE_SPAN_REGEX)) {
    if (qMatch.index !== undefined && /\s/.test(qMatch[0])) {
      dialogueQuoteSpans.push({ start: qMatch.index, end: qMatch.index + qMatch[0].length });
    }
  }

  // 0. Curated Korean/mixed domain phrases ("구글 TPU", "자체 AI칩", "AI 에이전트", "AI 칩 수출 규제")
  for (const entry of KOREAN_DOMAIN_PHRASE_PATTERNS) {
    entry.regex.lastIndex = 0;
    if (entry.regex.test(text)) {
      const parts = entry.phrase
        .split(/\s+/)
        .map((p) => normalizeKeyword(stripKoreanSuffix(p)))
        .filter((p) => p.length >= 2);
      addCandidate(map, entry.phrase, baseWeight + 0.8, true, parts);
    }
  }

  // 1. Spaced Korean + model/version compounds ("아이폰 18" -> "아이폰18", "갤럭시 S26")
  for (const match of text.matchAll(KOREAN_MODEL_COMPOUND_REGEX)) {
    const stem = match[1];
    const suffixNum = match[2];
    const normalizedStem = normalizeKeyword(stem);
    if (
      !KOREAN_STOPWORDS.has(normalizedStem) &&
      !KOREAN_NON_MODEL_PREFIXES.has(normalizedStem) &&
      !isKoreanPredicate(stem)
    ) {
      const display = `${stem}${suffixNum}`;
      addCandidate(map, display, baseWeight + 0.6, true, [normalizedStem]);
    }
  }

  // 1b. Korean entity + English acronym compound ("구글 TPU", "삼성 HBM4")
  for (const match of text.matchAll(KOREAN_ENGLISH_COMPOUND_REGEX)) {
    const koWord = stripKoreanSuffix(match[1], context.protectedNames);
    const enWord = match[2];
    const koNorm = normalizeKeyword(koWord);
    const enNorm = normalizeKeyword(enWord);
    if (
      koNorm.length >= 2 &&
      !KOREAN_STOPWORDS.has(koNorm) &&
      !isKoreanPredicate(koWord) &&
      !ENGLISH_STOPWORDS.has(enNorm)
    ) {
      addCandidate(map, `${koWord} ${enWord}`, baseWeight + 0.6, true, [koNorm, enNorm]);
    }
  }

  // 1c. Korean noun + tech head noun compound ("구조 로봇", "탐사 드론", "고체 배터리")
  for (const match of text.matchAll(KOREAN_TECH_HEAD_COMPOUND_REGEX)) {
    const modifier = stripKoreanSuffix(match[1], context.protectedNames);
    const head = match[2];
    const modNorm = normalizeKeyword(modifier);
    const headNorm = normalizeKeyword(head);
    if (
      modNorm.length >= 2 &&
      !KOREAN_STOPWORDS.has(modNorm) &&
      !isKoreanPredicate(match[1]) &&
      !isKoreanPredicate(modifier) &&
      !isKoreanOnomatopoeia(modifier)
    ) {
      addCandidate(map, `${modifier} ${head}`, baseWeight + 0.7, true, [modNorm, headNorm]);
    }
  }

  // 2. Special tech tokens (C++, C#, GPT-5, GPT-4o, Llama-3.3, Node.js, Next.js)
  const specialSpans: TextSpan[] = [];
  for (const match of text.matchAll(SPECIAL_TECH_TOKEN_REGEX)) {
    const rawMatch = match[0];
    const token = rawMatch.replace(/[.,;:!?]+$/, '');
    const normalized = normalizeKeyword(token);
    if (normalized.length >= 2 && !ENGLISH_STOPWORDS.has(normalized)) {
      addCandidate(map, token, baseWeight + 0.6, true);
      if (match.index !== undefined) {
        specialSpans.push({ start: match.index, end: match.index + token.length });
      }
    }
  }

  // 3. Adjacent TitleCase English bigrams not already covered by DOMAIN_BIGRAMS
  for (const match of text.matchAll(ENGLISH_PROPER_BIGRAM_REGEX)) {
    const w1 = match[1];
    const w2 = match[2];
    const k1 = normalizeKeyword(w1);
    const k2 = normalizeKeyword(w2);
    const pairKey = `${k1} ${k2}`;
    if (!DOMAIN_BIGRAMS.has(pairKey) && !ENGLISH_STOPWORDS.has(k1) && !ENGLISH_STOPWORDS.has(k2)) {
      addCandidate(map, `${w1} ${w2}`, baseWeight + 0.5, true, [k1, k2]);
    }
  }

  // 4. Known domain bigrams across adjacent English words
  for (const match of text.matchAll(ADJACENT_ENGLISH_BIGRAM_REGEX)) {
    const w1 = match[1];
    const w2 = match[2];
    const pair = `${w1} ${w2}`;
    const pairKey = pair.toLowerCase();
    if (DOMAIN_BIGRAMS.has(pairKey)) {
      addCandidate(map, pair, baseWeight + 0.5, true, [w1.toLowerCase(), w2.toLowerCase()]);
    }
  }

  // 5. General single tokens (Korean with suffix stripping, English words, Korean+model)
  for (const match of text.matchAll(GENERAL_TOKEN_REGEX)) {
    const raw = match[0].replace(/^[.+-]+|[.,;:!?-]+$/g, '').replace(/[’']s$/i, '');
    if (!raw) continue;

    if (
      match.index !== undefined &&
      isWithinSpans(match.index, match.index + raw.length, specialSpans)
    ) {
      continue;
    }

    const inDialogueQuote =
      match.index !== undefined &&
      isWithinSpans(match.index, match.index + raw.length, dialogueQuoteSpans);

    if (containsHangul(raw)) {
      if (isNoiseKoreanToken(raw)) {
        continue;
      }
      const stripped = stripKoreanSuffix(raw, context.protectedNames);
      const resolved = context.aliasMap.get(stripped) ?? stripped;
      const normalized = normalizeKeyword(resolved);
      if (isValidSingleToken(resolved, normalized)) {
        const isPriority = DOMAIN_PRIORITY_TERMS.has(normalized);
        const tokenWeight = inDialogueQuote && !isPriority ? baseWeight * 0.35 : baseWeight;
        // Only grant model-number bonus when letters/Hangul precede digits (e.g. "아이폰18", "트레이니엄2")
        const isModelLike = /[가-힣A-Za-z]+\d+[A-Za-z]?$/.test(resolved);
        addCandidate(map, resolved, tokenWeight + (isModelLike ? 0.5 : 0), isModelLike);
      }
      continue;
    }

    const normalized = normalizeKeyword(raw);
    if (isValidSingleToken(raw, normalized)) {
      const isPriority = DOMAIN_PRIORITY_TERMS.has(normalized);
      const tokenWeight = inDialogueQuote && !isPriority ? baseWeight * 0.35 : baseWeight;
      const isAcronymOrMixed = /^[A-Z]{2,6}$/.test(raw) || /[A-Za-z]\d|\d[A-Za-z]/.test(raw);
      addCandidate(map, raw, tokenWeight + (isAcronymOrMixed ? 0.3 : 0), isAcronymOrMixed);
    }
  }
}

export function extractKeywords(input: {
  title: string;
  summary?: string;
  maxKeywords?: number;
}): string[] {
  const maxKeywords = input.maxKeywords ?? 6;
  const { cleanTitle } = stripPublisherSuffix(input.title);
  const candidates = new Map<string, WeightedCandidate>();
  const context = buildArticleKoreanContext(
    input.summary ? `${cleanTitle}\n${input.summary}` : cleanTitle
  );

  collectFromSegment(cleanTitle, 2.0, candidates, context);
  if (input.summary) {
    collectFromSegment(input.summary, 1.0, candidates, context);
  }

  // Demote unigrams covered by a higher/equal-weight compound or bigram
  for (const candidate of candidates.values()) {
    if (!candidate.isCompound) continue;
    for (const part of candidate.coveredUnigrams) {
      const unigram = candidates.get(part);
      if (unigram && unigram.weight <= candidate.weight) {
        unigram.weight *= 0.45;
      }
    }
  }

  return Array.from(candidates.values())
    .filter((item) => item.weight >= 1.0)
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      return b.displayLabel.length - a.displayLabel.length;
    })
    .slice(0, maxKeywords)
    .map((item) => item.displayLabel);
}
