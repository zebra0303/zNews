const KOREAN_SUFFIXES = [
  '에서는',
  '으로는',
  '이라는',
  '이라니',
  '까지는',
  '부터는',
  '에게는',
  '한테는',
  '처럼은',
  '보다는',
  '부터다',
  '뿐이다',
  '까지다',
  '마저도',
  '이라도',
  '에서',
  '으로',
  '부터',
  '까지',
  '에게',
  '한테',
  '처럼',
  '보다',
  '마저',
  '조차',
  '밖에',
  '라니',
  '일까',
  '인가',
  '라도',
  '만의',
  '만은',
  '만에',
  '들이',
  '들은',
  '들을',
  '들의',
  '들도',
  '들과',
  '이나',
  '이며',
  '이고',
  '이다',
  '에도',
  '에만',
  '로도',
  '로의',
  '와의',
  '과의',
  '서',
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
];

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

export function stripKoreanSuffix(token: string): string {
  let current = token.trim();
  if (!containsHangul(current)) return current;

  for (let pass = 0; pass < 2; pass += 1) {
    let stripped = false;
    for (const suffix of KOREAN_SUFFIXES) {
      if (current.endsWith(suffix)) {
        const stem = current.slice(0, -suffix.length);
        if (stem.length >= 2) {
          current = stem;
          stripped = true;
          break;
        }
      }
    }
    if (!stripped) break;
  }
  return current;
}

export function normalizeKeyword(raw: string): string {
  const collapsed = raw
    .trim()
    .replace(/[’']s$/i, '')
    .replace(/\s+/g, ' ');
  // Merge Korean word + short model/version token: "아이폰 18" -> "아이폰18", "갤럭시 S26" -> "갤럭시s26"
  const mergedKoreanModel = collapsed.replace(/([가-힣]+)\s+([A-Za-z]?\d+[A-Za-z]?)\b/g, '$1$2');
  return mergedKoreanModel.toLowerCase();
}
