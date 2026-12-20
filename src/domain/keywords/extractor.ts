import { DOMAIN_BIGRAMS, ENGLISH_STOPWORDS, KOREAN_STOPWORDS } from './stopwords';
import {
  containsHangul,
  normalizeKeyword,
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

const KOREAN_MODEL_COMPOUND_REGEX =
  /([가-힣]{2,})\s+([A-Za-z]?\d{1,4}[A-Za-z]?)(?=$|[\s,.;:!?()[\]"'가-힣])/g;

const ENGLISH_PROPER_BIGRAM_REGEX = /\b([A-Z][a-zA-Z0-9]{1,20})(?=\s+([A-Z][a-zA-Z0-9]{1,20})\b)/g;

const ADJACENT_ENGLISH_BIGRAM_REGEX = /\b([A-Za-z]+)(?=\s+([A-Za-z]+)\b)/g;

const GENERAL_TOKEN_REGEX = /[가-힣A-Za-z0-9][가-힣A-Za-z0-9.+#-]*/g;

function isValidSingleToken(token: string, normalized: string): boolean {
  if (!normalized || normalized.length < 2) return false;
  if (/^\d+(?:\.\d+)*$/.test(normalized)) return false;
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

function addCandidate(
  map: Map<string, WeightedCandidate>,
  rawDisplay: string,
  weight: number,
  isCompound: boolean,
  coveredUnigrams: string[] = []
): void {
  const key = normalizeKeyword(rawDisplay);
  if (!key || key.length < 2) return;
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
    weight,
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
  const text = stripHtmlAndDecode(rawText);
  if (!text) return;

  // 1. Spaced Korean + model/version compounds ("아이폰 18" -> "아이폰18")
  for (const match of text.matchAll(KOREAN_MODEL_COMPOUND_REGEX)) {
    const stem = match[1];
    const suffixNum = match[2];
    if (!KOREAN_STOPWORDS.has(stem)) {
      const display = `${stem}${suffixNum}`;
      addCandidate(map, display, baseWeight + 0.6, true, [normalizeKeyword(stem)]);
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

  // 5. General single tokens (Korean with suffix stripping, English words, Korean+number)
  for (const match of text.matchAll(GENERAL_TOKEN_REGEX)) {
    const raw = match[0].replace(/^[.+-]+|[.,;:!?-]+$/g, '').replace(/[’']s$/i, '');
    if (!raw) continue;

    if (
      match.index !== undefined &&
      isWithinSpans(match.index, match.index + raw.length, specialSpans)
    ) {
      continue;
    }

    if (containsHangul(raw)) {
      const stripped = stripKoreanSuffix(raw);
      const normalized = normalizeKeyword(stripped);
      if (isValidSingleToken(stripped, normalized)) {
        const hasDigit = /\d/.test(stripped);
        addCandidate(map, stripped, baseWeight + (hasDigit ? 0.5 : 0), hasDigit);
      }
      continue;
    }

    const normalized = normalizeKeyword(raw);
    if (isValidSingleToken(raw, normalized)) {
      const isAcronymOrMixed = /^[A-Z]{2,6}$/.test(raw) || /[A-Za-z]\d|\d[A-Za-z]/.test(raw);
      addCandidate(map, raw, baseWeight + (isAcronymOrMixed ? 0.3 : 0), isAcronymOrMixed);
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
