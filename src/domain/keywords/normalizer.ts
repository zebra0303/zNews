const KOREAN_SUFFIXES = [
  '에서는',
  '으로는',
  '이라는',
  '까지는',
  '부터는',
  '에게는',
  '한테는',
  '처럼은',
  '보다는',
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
  '이나',
  '이며',
  '이고',
  '이다',
  '했다',
  '하는',
  '되는',
  '된다',
  '하며',
  '하고',
  '에도',
  '에만',
  '로도',
  '로의',
  '와의',
  '과의',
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
