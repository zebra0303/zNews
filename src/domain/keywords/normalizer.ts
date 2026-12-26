import { normalizeKeywordOrExpression } from './query-expression';

type SuffixPhonology =
  'any' | 'batchim' | 'no_batchim' | 'no_batchim_or_rieul' | 'batchim_not_rieul';

interface KoreanSuffixRule {
  suffix: string;
  phonology: SuffixPhonology;
}

// Ordered longest-first for single-pass matching (prevents destructive 2-pass stripping
// such as "김정은이" -> "김정은" -> "김정" or "고속도로를" -> "고속도로" -> "고속도").
const KOREAN_SUFFIX_RULES: readonly KoreanSuffixRule[] = [
  // 3-char stacked particles
  { suffix: '에서는', phonology: 'any' },
  { suffix: '에서도', phonology: 'any' },
  { suffix: '에서만', phonology: 'any' },
  { suffix: '에서의', phonology: 'any' },
  { suffix: '으로는', phonology: 'batchim_not_rieul' },
  { suffix: '으로도', phonology: 'batchim_not_rieul' },
  { suffix: '으로만', phonology: 'batchim_not_rieul' },
  { suffix: '으로의', phonology: 'batchim_not_rieul' },
  { suffix: '이라는', phonology: 'batchim' },
  { suffix: '이라니', phonology: 'batchim' },
  { suffix: '이라도', phonology: 'batchim' },
  { suffix: '까지는', phonology: 'any' },
  { suffix: '까지도', phonology: 'any' },
  { suffix: '까지의', phonology: 'any' },
  { suffix: '부터는', phonology: 'any' },
  { suffix: '부터도', phonology: 'any' },
  { suffix: '부터의', phonology: 'any' },
  { suffix: '에게는', phonology: 'any' },
  { suffix: '에게도', phonology: 'any' },
  { suffix: '에게의', phonology: 'any' },
  { suffix: '한테는', phonology: 'any' },
  { suffix: '처럼은', phonology: 'any' },
  { suffix: '보다는', phonology: 'any' },
  { suffix: '부터다', phonology: 'any' },
  { suffix: '뿐이다', phonology: 'any' },
  { suffix: '까지다', phonology: 'any' },
  { suffix: '마저도', phonology: 'any' },
  { suffix: '들까지', phonology: 'any' },
  { suffix: '들에서', phonology: 'any' },
  // 2-char particles & stacked 1+1 particles
  { suffix: '에서', phonology: 'any' },
  { suffix: '으로', phonology: 'batchim_not_rieul' },
  { suffix: '부터', phonology: 'any' },
  { suffix: '까지', phonology: 'any' },
  { suffix: '에게', phonology: 'any' },
  { suffix: '한테', phonology: 'any' },
  { suffix: '처럼', phonology: 'any' },
  { suffix: '보다', phonology: 'any' },
  { suffix: '마저', phonology: 'any' },
  { suffix: '조차', phonology: 'any' },
  { suffix: '밖에', phonology: 'any' },
  { suffix: '라니', phonology: 'no_batchim' },
  { suffix: '일까', phonology: 'any' },
  { suffix: '인가', phonology: 'any' },
  { suffix: '라도', phonology: 'no_batchim' },
  { suffix: '만이', phonology: 'any' },
  { suffix: '만은', phonology: 'any' },
  { suffix: '만을', phonology: 'any' },
  { suffix: '만의', phonology: 'any' },
  { suffix: '만에', phonology: 'any' },
  { suffix: '만도', phonology: 'any' },
  { suffix: '들이', phonology: 'any' },
  { suffix: '들은', phonology: 'any' },
  { suffix: '들을', phonology: 'any' },
  { suffix: '들의', phonology: 'any' },
  { suffix: '들도', phonology: 'any' },
  { suffix: '들과', phonology: 'any' },
  { suffix: '들만', phonology: 'any' },
  { suffix: '이나', phonology: 'batchim' },
  { suffix: '이며', phonology: 'batchim' },
  { suffix: '이고', phonology: 'batchim' },
  { suffix: '이다', phonology: 'batchim' },
  { suffix: '에도', phonology: 'any' },
  { suffix: '에만', phonology: 'any' },
  { suffix: '에는', phonology: 'any' },
  { suffix: '로도', phonology: 'no_batchim_or_rieul' },
  { suffix: '로의', phonology: 'no_batchim_or_rieul' },
  { suffix: '로는', phonology: 'no_batchim_or_rieul' },
  { suffix: '로만', phonology: 'no_batchim_or_rieul' },
  { suffix: '와의', phonology: 'no_batchim' },
  { suffix: '와도', phonology: 'no_batchim' },
  { suffix: '과의', phonology: 'batchim' },
  { suffix: '과도', phonology: 'batchim' },
  // 1-char particles with 받침 (jongseong) harmony
  { suffix: '서', phonology: 'any' },
  { suffix: '은', phonology: 'batchim' },
  { suffix: '는', phonology: 'no_batchim' },
  { suffix: '이', phonology: 'batchim' },
  { suffix: '가', phonology: 'no_batchim' },
  { suffix: '을', phonology: 'batchim' },
  { suffix: '를', phonology: 'no_batchim' },
  { suffix: '의', phonology: 'any' },
  { suffix: '에', phonology: 'any' },
  { suffix: '로', phonology: 'no_batchim_or_rieul' },
  { suffix: '와', phonology: 'no_batchim' },
  { suffix: '과', phonology: 'batchim' },
  { suffix: '도', phonology: 'any' },
  { suffix: '만', phonology: 'any' },
];

// Compound noun endings whose final syllable ("로", "도", "의", "이", "서") is lexical, not a particle.
const PROTECTED_KOREAN_ENDINGS_REGEX =
  /(?:프로|제로|마이크로|매크로|메트로|히어로|도로|철도|궤도|반도|열도|군도|수도|신도|구도|강도|속도|온도|습도|밀도|고도|각도|제도|태도|정도|용도|의도|보도|매도|지도|시도|주의|회의|협의|심의|논의|건의|항의|결의|합의|동의|정의|의의|취의|어린이|고양이|개구리|코끼리|동아리|이야기|보고서|계획서|제안서|설명서|계약서|백서|도서|문서|부서)$/;

// High-frequency Korean proper nouns & public figures whose final syllable collides with a particle.
export const PROTECTED_KOREAN_PROPER_NOUNS = new Set([
  // Public figures ending in particle characters (은/이/서/만/도/로/가/의/에)
  '김정은',
  '김고은',
  '이지은',
  '이정은',
  '박지은',
  '정재은',
  '이승만',
  '김민서',
  '이준서',
  '김현서',
  '최민서',
  '김소이',
  '김유이',
  // Provinces, islands & regions ending in 도/로/만/서/이
  '경기도',
  '강원도',
  '충청도',
  '충청북도',
  '충청남도',
  '전라도',
  '전라북도',
  '전라남도',
  '경상도',
  '경상북도',
  '경상남도',
  '제주도',
  '평안도',
  '평안북도',
  '평안남도',
  '함경도',
  '함경북도',
  '함경남도',
  '황해도',
  '울릉도',
  '여의도',
  '거제도',
  '강화도',
  '백령도',
  '연평도',
  '마라도',
  '한반도',
  '우크라이나',
  '교차로',
  '테헤란로',
  '세종대로',
]);

function matchesStemPhonology(stem: string, phonology: SuffixPhonology): boolean {
  if (phonology === 'any') return true;
  const lastChar = stem[stem.length - 1];
  if (!lastChar) return false;
  const code = lastChar.charCodeAt(0);
  // Non-Hangul stem endings (e.g. "아이폰18이", "GPT-5은", "TSMC가") stay permissive
  if (code < 0xac00 || code > 0xd7a3) return true;
  const jongseong = (code - 0xac00) % 28;
  switch (phonology) {
    case 'batchim':
      return jongseong !== 0;
    case 'batchim_not_rieul':
      return jongseong !== 0 && jongseong !== 8;
    case 'no_batchim':
      return jongseong === 0;
    case 'no_batchim_or_rieul':
      return jongseong === 0 || jongseong === 8;
  }
}

const KOREAN_NUMERIC_COUNTER_REGEX =
  /^\d+(?:[.,]\d+)?(?:분의|분|배|년만|년|개월|달|월|일|주|시간|초|위|차|단|개|명|건|회|종|곳|대|원|만원|억원|조원|천원|억|조|만|천|백|달러|센트|유로|엔|위안|%|퍼센트|포인트|단계|세대|점|호|층|편|부|권|장|쪽|가지|배수|배로|나노|nm|ghz|mhz|gb|tb|mb|kb|kw|mw|gw|km|cm|mm|kg|mg)$/i;

// Matches reduplicated Korean onomatopoeia / mimetic adverbs (e.g. "엉금엉금", "성큼성큼", "쑥쑥")
const KOREAN_ONOMATOPOEIA_REGEX = /^(?:([가-힣]{2})\1|([가-힣])\2)$/;

const KOREAN_PREDICATE_ENDING_REGEX =
  /(?:[가-힣]+(?:됐다|했다|졌다|났다|섰다|왔다|갔다|봤다|줬다|쳤다|탔다|냈다|뺐다|뒀다|렀다|켰다|혔다|렸다|였다|었다|았다|한다|된다|있다|없다|같다|싶다|크다|작다|높다|낮다|많다|적다|좋다|빠르다|느리다|는데|지만|하며|하고|해서|하여|되며|되고|돼서|되어|하기|되기|하는|되는|했던|됐던|적인|스러운|추고|피고|우고|리고|앞서|이어|따라|통해|위해|대해|관해|인해|비해|게요|을게요|어요|아요|해요|여요|네요|군요|지요|까요|세요|셔요|습니다|읍니다|입니다|잖아|잖아요|거든요|는데요|다며|라며|자며|냐며|다고|라고|자고|냐고|다니|라니|더라|던데|구나|아서|어서|가서|와서|나서|줘서|봐서|면서|으며|으면|려면|려고|도록|자마자|더니|니까|므로|지는|리는|치는|키는|기는|비는|미는|시는|우는|이는|오는|가는|내는|주는|보는|타는|쓰는|만드는|이끄는|높이는|낮추는|줄이는|늘리는|바꾸는|찾는|여는|닫는|던지는)|[가-힣]{2,}(?:한|된|할|될|함|됨)|^(?:좁은|넓은|깊은|높은|낮은|작은|큰|빠른|느린|쉬운|어려운|새로운|다른|같은|많은|적은|좋은|나쁜|뜨거운|차가운|무거운|가벼운|강한|약한|구해|살려|도와|지켜|찾아|만나|떠나|돌아|올라|내려|들어가|나와|지나가))$/;

const HEADLINE_BRACKET_TAG_REGEX =
  /^\s*(?:\[(?:영상|포토|단독|속보|종합|인터뷰|르포|기획|카드뉴스|그래픽|오피니언|사설|칼럼|기고|특집|브리핑|현장|화보|뉴스|1보|2보|3보|긴급|공식|단신)\]|【[^】]{1,12}】|〈[^〉]{1,12}〉|\((?:종합|영상|포토|속보|단독)\))\s*/g;

export function stripHeadlineTags(raw: string): string {
  return raw.replace(HEADLINE_BRACKET_TAG_REGEX, '').trim();
}

export function isKoreanOnomatopoeia(token: string): boolean {
  return KOREAN_ONOMATOPOEIA_REGEX.test(token.trim());
}

export function isKoreanNumericCounter(token: string): boolean {
  return KOREAN_NUMERIC_COUNTER_REGEX.test(token.trim());
}

export function isKoreanPredicate(token: string): boolean {
  const trimmed = token.trim();
  if (!containsHangul(trimmed)) return false;
  return KOREAN_PREDICATE_ENDING_REGEX.test(trimmed);
}

/**
 * Returns true if a Korean token is non-topical noise (numeric counter, fraction,
 * mimetic/onomatopoeic adverb, or conjugated verb/adjective predicate).
 */
export function isNoiseKoreanToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return true;
  if (/^분의\s*\d+/.test(trimmed)) return true;
  return (
    isKoreanNumericCounter(trimmed) || isKoreanOnomatopoeia(trimmed) || isKoreanPredicate(trimmed)
  );
}

function decodeCodePoint(codePoint: number): string {
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : '';
}

export function containsHangul(text: string): boolean {
  return /[가-힣]/.test(text);
}

export function stripHtmlAndDecode(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => decodeCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex: string) => decodeCodePoint(Number.parseInt(hex, 16)))
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripPublisherSuffix(title: string): { cleanTitle: string; publisher?: string } {
  const trimmed = stripHtmlAndDecode(title);
  const match = trimmed.match(/^(.*)\s[-–—|]\s(.+)$/);
  if (!match) {
    return { cleanTitle: trimmed };
  }
  const head = match[1].trim();
  const tail = match[2].trim();
  if (head.length < 6 || tail.length < 2 || tail.length > 40 || tail.split(/\s+/).length > 5) {
    return { cleanTitle: trimmed };
  }
  return { cleanTitle: head, publisher: tail };
}

function isProtectedKoreanStem(stem: string, protectedTerms?: ReadonlySet<string>): boolean {
  return (
    PROTECTED_KOREAN_PROPER_NOUNS.has(stem) ||
    PROTECTED_KOREAN_ENDINGS_REGEX.test(stem) ||
    Boolean(protectedTerms?.has(stem))
  );
}

export function stripKoreanSuffix(token: string, protectedTerms?: ReadonlySet<string>): string {
  const current = token.trim();
  if (!containsHangul(current)) return current;
  if (isProtectedKoreanStem(current, protectedTerms)) {
    return current;
  }

  // Pass 1: Prefer the LONGEST protected stem (check shortest suffixes first)
  // (e.g., "이승만이" -> "이승만" via "이" rather than "이승" via "만이";
  // "고속도로도" -> "고속도로" via "도" rather than "고속도" via "로도").
  for (let i = KOREAN_SUFFIX_RULES.length - 1; i >= 0; i -= 1) {
    const { suffix, phonology } = KOREAN_SUFFIX_RULES[i];
    if (!current.endsWith(suffix)) continue;
    const stem = current.slice(0, -suffix.length);
    if (stem.length < 2) continue;
    if (!matchesStemPhonology(stem, phonology)) continue;
    if (isProtectedKoreanStem(stem, protectedTerms)) {
      return stem;
    }
  }

  // Pass 2: Fallback to single-pass longest-match suffix stripping.
  for (const { suffix, phonology } of KOREAN_SUFFIX_RULES) {
    if (!current.endsWith(suffix)) continue;
    const stem = current.slice(0, -suffix.length);
    if (stem.length < 2) continue;
    if (!matchesStemPhonology(stem, phonology)) continue;
    return stem;
  }

  return current;
}

export function normalizeKeyword(raw: string): string {
  return normalizeKeywordOrExpression(raw);
}
