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
  isKoreanNumericCounter,
  isKoreanOnomatopoeia,
  isKoreanPredicate,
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
  if (isKoreanNumericCounter(token) || isKoreanNumericCounter(normalized)) return false;
  if (containsHangul(normalized)) {
    if (isKoreanOnomatopoeia(token) || isKoreanOnomatopoeia(normalized)) return false;
    if (isKoreanPredicate(token) || isKoreanPredicate(normalized)) return false;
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

function collectFromSegment(
  rawText: string,
  baseWeight: number,
  map: Map<string, WeightedCandidate>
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
    const koWord = stripKoreanSuffix(match[1]);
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
    const modifier = stripKoreanSuffix(match[1]);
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
      if (isKoreanNumericCounter(raw) || isKoreanPredicate(raw) || isKoreanOnomatopoeia(raw)) {
        continue;
      }
      const stripped = stripKoreanSuffix(raw);
      const normalized = normalizeKeyword(stripped);
      if (isValidSingleToken(stripped, normalized)) {
        const isPriority = DOMAIN_PRIORITY_TERMS.has(normalized);
        const tokenWeight = inDialogueQuote && !isPriority ? baseWeight * 0.35 : baseWeight;
        // Only grant model-number bonus when letters/Hangul precede digits (e.g. "아이폰18", "트레이니엄2")
        const isModelLike = /[가-힣A-Za-z]+\d+[A-Za-z]?$/.test(stripped);
        addCandidate(map, stripped, tokenWeight + (isModelLike ? 0.5 : 0), isModelLike);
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

  collectFromSegment(cleanTitle, 2.0, candidates);
  if (input.summary) {
    collectFromSegment(input.summary, 1.0, candidates);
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
