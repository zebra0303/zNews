export type ExprNode =
  | { type: 'term'; value: string; quoted: boolean }
  | { type: 'not'; child: ExprNode }
  | { type: 'and'; children: ExprNode[] }
  | { type: 'or'; children: ExprNode[] };

export interface ParsedKeywordExpression {
  raw: string;
  isExpression: boolean;
  valid: boolean;
  error?: string;
  ast?: ExprNode;
  canonical: string;
  positiveTerms: string[];
  negativeTerms: string[];
  termCount: number;
}

export type ExpressionPreviewToken =
  | { kind: 'term'; text: string }
  | { kind: 'exclude'; text: string }
  | { kind: 'op'; text: '또는' | '그리고' | '제외' }
  | { kind: 'paren'; text: '(' | ')' };

export interface SearchableArticleFields {
  title: string;
  summary?: string;
  sourceLabel?: string;
  originKeyword?: string;
  keywords?: string[];
}

export const MAX_EXPRESSION_LENGTH = 160;
export const MAX_EXPRESSION_TERMS = 12;

const KNOWN_AMPERSAND_TERMS = new Set([
  'r&d',
  'm&a',
  'q&a',
  's&p',
  'at&t',
  'h&m',
  'p&g',
  'f&b',
  'b&b',
  'j&j',
  'b&o',
  't&c',
  'd&d',
  'a&r',
]);

type Token =
  | { kind: 'LPAREN' }
  | { kind: 'RPAREN' }
  | { kind: 'OR' }
  | { kind: 'AND'; symbol: '&' | '+' }
  | { kind: 'NOT' }
  | { kind: 'TERM'; value: string; quoted: boolean };

function normalizePlainTerm(raw: string): string {
  const collapsed = raw
    .trim()
    .replace(/[’']s$/i, '')
    .replace(/\s+/g, ' ');
  return collapsed.replace(/([가-힣]+)\s+([A-Za-z]?\d+[A-Za-z]?)\b/g, '$1$2').toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWhitespace(ch: string): boolean {
  return /\s/.test(ch);
}

function isTokenBoundaryChar(ch: string | undefined): boolean {
  return ch === undefined || isWhitespace(ch) || ch === '(' || ch === ')' || ch === '|';
}

function tokenize(raw: string): { tokens: Token[]; hasOperator: boolean; error?: string } {
  const tokens: Token[] = [];
  let hasOperator = false;
  let i = 0;
  const len = raw.length;

  while (i < len) {
    if (isWhitespace(raw[i])) {
      i += 1;
      continue;
    }

    const ch = raw[i];
    const prevToken = tokens[tokens.length - 1];
    const atUnaryPosition =
      i === 0 ||
      isWhitespace(raw[i - 1]) ||
      prevToken?.kind === 'LPAREN' ||
      prevToken?.kind === 'RPAREN' ||
      prevToken?.kind === 'OR' ||
      prevToken?.kind === 'AND' ||
      prevToken?.kind === 'NOT';

    if (ch === '(') {
      tokens.push({ kind: 'LPAREN' });
      hasOperator = true;
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ kind: 'RPAREN' });
      hasOperator = true;
      i += 1;
      continue;
    }

    if (ch === '|') {
      tokens.push({ kind: 'OR' });
      hasOperator = true;
      i += 1;
      continue;
    }

    if (ch === '&') {
      tokens.push({ kind: 'AND', symbol: '&' });
      hasOperator = true;
      i += 1;
      continue;
    }

    if (ch === '+') {
      const next = raw[i + 1];
      if (atUnaryPosition || (next !== '+' && !isTokenBoundaryChar(next))) {
        tokens.push({ kind: 'AND', symbol: '+' });
        hasOperator = true;
        i += 1;
        continue;
      }
    }

    if (ch === '-' && atUnaryPosition) {
      tokens.push({ kind: 'NOT' });
      hasOperator = true;
      i += 1;
      continue;
    }

    if (ch === '"') {
      hasOperator = true;
      const start = i + 1;
      let end = start;
      while (end < len && raw[end] !== '"') {
        end += 1;
      }
      if (end >= len) {
        return { tokens: [], hasOperator: true, error: '따옴표(")가 닫히지 않았습니다.' };
      }
      const phrase = raw.slice(start, end).trim().replace(/\s+/g, ' ');
      if (!phrase) {
        return { tokens: [], hasOperator: true, error: '빈 따옴표("")는 사용할 수 없습니다.' };
      }
      tokens.push({ kind: 'TERM', value: phrase, quoted: true });
      i = end + 1;
      continue;
    }

    // Check if the uninterrupted chunk is a known "&" brand/initialism like R&D, M&A, AT&T
    const chunkStart = i;
    let chunkEnd = i;
    while (
      chunkEnd < len &&
      !isWhitespace(raw[chunkEnd]) &&
      raw[chunkEnd] !== '(' &&
      raw[chunkEnd] !== ')' &&
      raw[chunkEnd] !== '|' &&
      raw[chunkEnd] !== '"'
    ) {
      chunkEnd += 1;
    }
    const wholeChunk = raw.slice(chunkStart, chunkEnd);
    if (KNOWN_AMPERSAND_TERMS.has(wholeChunk.toLowerCase())) {
      tokens.push({ kind: 'TERM', value: wholeChunk, quoted: false });
      i = chunkEnd;
      continue;
    }

    // Read a standard term stopping at operators
    let termEnd = i;
    while (termEnd < len) {
      const c = raw[termEnd];
      if (isWhitespace(c) || c === '(' || c === ')' || c === '|' || c === '"' || c === '&') {
        break;
      }
      if (c === '+') {
        // Keep trailing "+" (Disney+, S25+) and repeated "++" (C++) as part of the term,
        // while treating infix "+" (시안+중국) as an AND operator.
        const next = raw[termEnd + 1];
        const prev = termEnd > i ? raw[termEnd - 1] : undefined;
        if (next === '+' || prev === '+' || isTokenBoundaryChar(next)) {
          termEnd += 1;
          continue;
        }
        break;
      }
      termEnd += 1;
    }

    const value = raw.slice(i, termEnd);
    if (value) {
      tokens.push({ kind: 'TERM', value, quoted: false });
      i = termEnd;
    } else {
      i += 1;
    }
  }

  return { tokens, hasOperator };
}

class ExpressionParser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token | undefined {
    const token = this.tokens[this.pos];
    this.pos += 1;
    return token;
  }

  private canStartUnary(token: Token | undefined): boolean {
    return (
      token !== undefined &&
      (token.kind === 'TERM' || token.kind === 'LPAREN' || token.kind === 'NOT')
    );
  }

  parse(): { ast?: ExprNode; error?: string } {
    if (this.tokens.length === 0) {
      return { error: '검색어를 입력해 주세요.' };
    }
    const result = this.parseOr();
    if (result.error) return result;
    if (this.pos < this.tokens.length) {
      const unexpected = this.peek();
      if (unexpected?.kind === 'RPAREN') {
        return { error: '괄호의 열림/닫힘이 맞지 않습니다.' };
      }
      return { error: '검색 조건식 문법을 확인해 주세요.' };
    }
    return result;
  }

  private parseOr(): { ast?: ExprNode; error?: string } {
    const first = this.parseAnd();
    if (first.error || !first.ast) return first;

    const children: ExprNode[] = first.ast.type === 'or' ? [...first.ast.children] : [first.ast];
    while (this.peek()?.kind === 'OR') {
      this.consume();
      const next = this.parseAnd();
      if (next.error || !next.ast) {
        return { error: next.error ?? 'OR(|) 뒤에 검색어를 입력해 주세요.' };
      }
      if (next.ast.type === 'or') {
        children.push(...next.ast.children);
      } else {
        children.push(next.ast);
      }
    }

    return { ast: children.length === 1 ? children[0] : { type: 'or', children } };
  }

  private parseAnd(): { ast?: ExprNode; error?: string } {
    const leading = this.peek();
    if (leading?.kind === 'AND') {
      if (leading.symbol === '+') {
        // Allow optional leading "+" prefix on a required term (e.g. "+중국 (시안|서안) -채서안")
        this.consume();
      } else {
        return { error: '연산자(&, |) 앞에 검색어를 입력해 주세요.' };
      }
    }

    const first = this.parseUnary();
    if (first.error || !first.ast) return first;

    const children: ExprNode[] = first.ast.type === 'and' ? [...first.ast.children] : [first.ast];
    while (true) {
      const nextToken = this.peek();
      if (nextToken?.kind === 'AND') {
        this.consume();
        const rhs = this.parseUnary();
        if (rhs.error || !rhs.ast) {
          return { error: rhs.error ?? 'AND(&, +) 뒤에 검색어를 입력해 주세요.' };
        }
        if (rhs.ast.type === 'and') {
          children.push(...rhs.ast.children);
        } else {
          children.push(rhs.ast);
        }
        continue;
      }

      if (this.canStartUnary(nextToken)) {
        const rhs = this.parseUnary();
        if (rhs.error || !rhs.ast) return rhs;
        if (rhs.ast.type === 'and') {
          children.push(...rhs.ast.children);
        } else {
          children.push(rhs.ast);
        }
        continue;
      }

      break;
    }

    return { ast: children.length === 1 ? children[0] : { type: 'and', children } };
  }

  private parseUnary(): { ast?: ExprNode; error?: string } {
    const token = this.peek();
    if (!token) {
      return { error: '연산자 뒤에 검색어를 입력해 주세요.' };
    }

    if (token.kind === 'NOT') {
      this.consume();
      const child = this.parseUnary();
      if (child.error || !child.ast) {
        return { error: child.error ?? '제외 기호(-) 뒤에 검색어를 입력해 주세요.' };
      }
      return { ast: { type: 'not', child: child.ast } };
    }

    if (token.kind === 'LPAREN') {
      this.consume();
      if (this.peek()?.kind === 'RPAREN') {
        return { error: '빈 괄호()는 사용할 수 없습니다.' };
      }
      const inner = this.parseOr();
      if (inner.error || !inner.ast) return inner;
      if (this.peek()?.kind !== 'RPAREN') {
        return { error: '괄호의 열림/닫힘이 맞지 않습니다.' };
      }
      this.consume();
      return { ast: inner.ast };
    }

    if (token.kind === 'TERM') {
      this.consume();
      return { ast: { type: 'term', value: token.value, quoted: token.quoted } };
    }

    if (token.kind === 'RPAREN') {
      return { error: '괄호의 열림/닫힘이 맞지 않습니다.' };
    }

    return { error: '연산자(&, +, |) 앞뒤에 검색어를 입력해 주세요.' };
  }
}

function collectTermStats(
  node: ExprNode,
  negated: boolean,
  positives: string[],
  negatives: string[]
): number {
  switch (node.type) {
    case 'term':
      if (negated) {
        negatives.push(node.value);
      } else {
        positives.push(node.value);
      }
      return 1;
    case 'not':
      return collectTermStats(node.child, !negated, positives, negatives);
    case 'and':
    case 'or':
      return node.children.reduce(
        (sum, child) => sum + collectTermStats(child, negated, positives, negatives),
        0
      );
  }
}

function formatCanonicalTerm(value: string, quoted: boolean): string {
  const norm = normalizePlainTerm(value);
  if (quoted || /\s/.test(norm) || /[|&+()"-]/.test(norm)) {
    return `"${norm}"`;
  }
  return norm;
}

function formatCanonicalAst(node: ExprNode): string {
  switch (node.type) {
    case 'term':
      return formatCanonicalTerm(node.value, node.quoted);
    case 'not': {
      const inner = formatCanonicalAst(node.child);
      return node.child.type === 'and' || node.child.type === 'or' ? `-(${inner})` : `-${inner}`;
    }
    case 'or':
      return node.children
        .map((child) => {
          const formatted = formatCanonicalAst(child);
          return child.type === 'and' ? `(${formatted})` : formatted;
        })
        .join('|');
    case 'and': {
      const positiveParts: string[] = [];
      const negativeParts: string[] = [];
      for (const child of node.children) {
        if (child.type === 'not') {
          negativeParts.push(formatCanonicalAst(child));
        } else {
          const formatted = formatCanonicalAst(child);
          positiveParts.push(child.type === 'or' ? `(${formatted})` : formatted);
        }
      }
      const posStr = positiveParts.join('&');
      if (negativeParts.length === 0) return posStr;
      if (!posStr) return negativeParts.join(' ');
      return `${posStr} ${negativeParts.join(' ')}`;
    }
  }
}

const parseCache = new Map<string, ParsedKeywordExpression>();
const MAX_PARSE_CACHE_SIZE = 500;
const shortTermRegexCache = new Map<string, RegExp>();
const MAX_SHORT_REGEX_CACHE_SIZE = 200;

export interface PreparedArticleHaystack {
  haystack: string;
  compactHaystack: string;
}

/**
 * Fast check for whether a keyword string uses flexible boolean query operators.
 * Preserves plain keywords like "GPT-5", "Wi-Fi", "C++", "Disney+", "R&D", "AI 반도체".
 */
export function isKeywordExpression(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (!/[|&+()"-]/.test(trimmed)) return false;
  const parsed = parseKeywordExpression(trimmed);
  return parsed.isExpression;
}

/**
 * Parses a keyword or boolean query expression into a validated AST + canonical form.
 * Supports: `|` (OR), `&` / `+` / space (AND), `-` (NOT), `( ... )` grouping, `"..."` phrases.
 * Precedence: `()` > `-` > `&`/`+`/space > `|`.
 */
export function parseKeywordExpression(raw: string): ParsedKeywordExpression {
  const trimmed = raw.trim();
  const cached = parseCache.get(trimmed);
  if (cached) return cached;

  const storeResult = (result: ParsedKeywordExpression): ParsedKeywordExpression => {
    if (parseCache.size >= MAX_PARSE_CACHE_SIZE) {
      parseCache.clear();
    }
    parseCache.set(trimmed, result);
    return result;
  };

  if (!trimmed) {
    return storeResult({
      raw,
      isExpression: false,
      valid: false,
      error: '검색어를 입력해 주세요.',
      canonical: '',
      positiveTerms: [],
      negativeTerms: [],
      termCount: 0,
    });
  }

  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    return storeResult({
      raw,
      isExpression: true,
      valid: false,
      error: `검색 조건식은 ${MAX_EXPRESSION_LENGTH}자 이하로 입력해 주세요.`,
      canonical: '',
      positiveTerms: [],
      negativeTerms: [],
      termCount: 0,
    });
  }

  const { tokens, hasOperator, error: tokenError } = tokenize(trimmed);
  if (tokenError) {
    return storeResult({
      raw,
      isExpression: true,
      valid: false,
      error: tokenError,
      canonical: '',
      positiveTerms: [],
      negativeTerms: [],
      termCount: 0,
    });
  }

  if (!hasOperator) {
    const canonical = normalizePlainTerm(trimmed);
    return storeResult({
      raw,
      isExpression: false,
      valid: canonical.length >= 2,
      error: canonical.length < 2 ? '2글자 이상의 키워드를 입력해 주세요.' : undefined,
      canonical,
      positiveTerms: canonical ? [trimmed] : [],
      negativeTerms: [],
      termCount: canonical ? 1 : 0,
    });
  }

  const { ast, error: parseError } = new ExpressionParser(tokens).parse();
  if (parseError || !ast) {
    return storeResult({
      raw,
      isExpression: true,
      valid: false,
      error: parseError ?? '검색 조건식 문법을 확인해 주세요.',
      canonical: '',
      positiveTerms: [],
      negativeTerms: [],
      termCount: 0,
    });
  }

  const positiveTerms: string[] = [];
  const negativeTerms: string[] = [];
  const termCount = collectTermStats(ast, false, positiveTerms, negativeTerms);

  if (positiveTerms.length === 0) {
    return storeResult({
      raw,
      isExpression: true,
      valid: false,
      error: '포함할 검색어를 1개 이상 입력해 주세요.',
      canonical: '',
      positiveTerms,
      negativeTerms,
      termCount,
    });
  }

  if (termCount > MAX_EXPRESSION_TERMS) {
    return storeResult({
      raw,
      isExpression: true,
      valid: false,
      error: `조건식에는 최대 ${MAX_EXPRESSION_TERMS}개까지 단어를 넣을 수 있습니다.`,
      canonical: '',
      positiveTerms,
      negativeTerms,
      termCount,
    });
  }

  const canonical = formatCanonicalAst(ast);
  return storeResult({
    raw,
    isExpression: true,
    valid: true,
    ast,
    canonical,
    positiveTerms,
    negativeTerms,
    termCount,
  });
}

/**
 * Returns the canonical normalized key for either a plain keyword or a boolean expression.
 */
export function normalizeKeywordOrExpression(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/[|&+()"-]/.test(trimmed)) {
    return normalizePlainTerm(trimmed);
  }
  const parsed = parseKeywordExpression(trimmed);
  if (parsed.isExpression && parsed.valid && parsed.canonical) {
    return parsed.canonical;
  }
  return normalizePlainTerm(trimmed);
}

export function prepareArticleHaystack(
  article: SearchableArticleFields,
  includeMetadata = false
): PreparedArticleHaystack {
  const parts = [article.title, article.summary ?? ''];
  if (includeMetadata) {
    parts.push(article.sourceLabel ?? '', article.originKeyword ?? '', ...(article.keywords ?? []));
  }
  const haystack = parts.join(' ').trim().replace(/\s+/g, ' ').toLowerCase();
  const compactHaystack = haystack.replace(/([가-힣]+)\s+([a-z]?\d+[a-z]?)\b/gi, '$1$2');
  return { haystack, compactHaystack };
}

function getShortTermRegex(norm: string): RegExp {
  let cached = shortTermRegexCache.get(norm);
  if (!cached) {
    if (shortTermRegexCache.size >= MAX_SHORT_REGEX_CACHE_SIZE) {
      shortTermRegexCache.clear();
    }
    cached = new RegExp(`(?<![a-z0-9])${escapeRegExp(norm)}(?![a-z0-9])`, 'i');
    shortTermRegexCache.set(norm, cached);
  }
  return cached;
}

function matchesSingleTerm(haystack: string, compactHaystack: string, rawTerm: string): boolean {
  const rawLower = rawTerm.trim().replace(/\s+/g, ' ').toLowerCase();
  const norm = normalizePlainTerm(rawTerm);
  if (!norm) return false;

  // For short ASCII alphanumeric tokens (e.g. "ai", "ev", "vr", "llm", "go"), require ASCII
  // boundaries so "ai" matches "AI", "AI반도체", "AI-powered", but NOT "said" or "train".
  if (/^[a-z0-9]{1,3}$/.test(norm)) {
    return getShortTermRegex(norm).test(haystack);
  }

  return haystack.includes(rawLower) || haystack.includes(norm) || compactHaystack.includes(norm);
}

function evaluateAst(node: ExprNode, haystack: string, compactHaystack: string): boolean {
  switch (node.type) {
    case 'term':
      return matchesSingleTerm(haystack, compactHaystack, node.value);
    case 'not':
      return !evaluateAst(node.child, haystack, compactHaystack);
    case 'and':
      return node.children.every((child) => evaluateAst(child, haystack, compactHaystack));
    case 'or':
      return node.children.some((child) => evaluateAst(child, haystack, compactHaystack));
  }
}

/**
 * Evaluates a parsed boolean expression against an already-prepared haystack (fast hot-path).
 */
export function matchesPreparedExpression(
  prepared: PreparedArticleHaystack,
  parsed: ParsedKeywordExpression
): boolean {
  if (!parsed.valid) return false;
  if (!parsed.isExpression || !parsed.ast) {
    return matchesSingleTerm(prepared.haystack, prepared.compactHaystack, parsed.raw);
  }
  return evaluateAst(parsed.ast, prepared.haystack, prepared.compactHaystack);
}

/**
 * Evaluates whether an article's title/summary (and optionally metadata) matches
 * a parsed or raw boolean keyword expression.
 */
export function matchesKeywordExpression(
  article: SearchableArticleFields,
  expressionOrParsed: string | ParsedKeywordExpression,
  options: { includeMetadata?: boolean } = {}
): boolean {
  const parsed =
    typeof expressionOrParsed === 'string'
      ? parseKeywordExpression(expressionOrParsed)
      : expressionOrParsed;

  if (!parsed.valid) return false;
  const prepared = prepareArticleHaystack(article, Boolean(options.includeMetadata));
  return matchesPreparedExpression(prepared, parsed);
}

function formatGoogleTerm(value: string, quoted: boolean): string {
  const clean = value.replace(/"/g, '').trim();
  if (quoted || /\s/.test(clean)) {
    return `"${clean}"`;
  }
  return clean;
}

function formatGoogleNot(node: ExprNode): string {
  if (node.type === 'term') {
    return `-${formatGoogleTerm(node.value, node.quoted)}`;
  }
  if (node.type === 'or') {
    // De Morgan: NOT(A OR B) === NOT A AND NOT B
    return node.children.map((child) => formatGoogleNot(child)).join(' ');
  }
  return `-(${formatGoogleAst(node)})`;
}

function formatGoogleAst(node: ExprNode): string {
  switch (node.type) {
    case 'term':
      return formatGoogleTerm(node.value, node.quoted);
    case 'not':
      return formatGoogleNot(node.child);
    case 'and':
      return node.children
        .map((child) => {
          const formatted = formatGoogleAst(child);
          return child.type === 'or' ? `(${formatted})` : formatted;
        })
        .join(' ');
    case 'or':
      return node.children
        .map((child) => {
          const formatted = formatGoogleAst(child);
          return child.type === 'and' ? `(${formatted})` : formatted;
        })
        .join(' OR ');
  }
}

/**
 * Compiles a keyword expression into native Google News search query syntax.
 * Example: "(시안|서안)&중국 -채서안" -> "(시안 OR 서안) 중국 -채서안"
 */
export function toGoogleNewsQuery(expressionOrParsed: string | ParsedKeywordExpression): string {
  const parsed =
    typeof expressionOrParsed === 'string'
      ? parseKeywordExpression(expressionOrParsed)
      : expressionOrParsed;

  if (!parsed.isExpression || !parsed.valid || !parsed.ast) {
    return parsed.raw.trim();
  }
  return formatGoogleAst(parsed.ast);
}

function expandPositiveDnf(node: ExprNode, cap: number): string[][] {
  switch (node.type) {
    case 'term':
      return [[node.value]];
    case 'not':
      // Exclusions are handled via strict AST post-filtering for Naver News API.
      return [[]];
    case 'or': {
      const clauses: string[][] = [];
      for (const child of node.children) {
        for (const clause of expandPositiveDnf(child, cap)) {
          clauses.push(clause);
          if (clauses.length >= cap) return clauses;
        }
      }
      return clauses;
    }
    case 'and': {
      let acc: string[][] = [[]];
      for (const child of node.children) {
        const childClauses = expandPositiveDnf(child, cap);
        const next: string[][] = [];
        for (const left of acc) {
          for (const right of childClauses) {
            const merged = [...left];
            const seen = new Set(merged.map((t) => normalizePlainTerm(t)));
            for (const term of right) {
              const norm = normalizePlainTerm(term);
              if (norm && !seen.has(norm)) {
                seen.add(norm);
                merged.push(term);
              }
            }
            next.push(merged);
            if (next.length >= cap) break;
          }
          if (next.length >= cap) break;
        }
        acc = next;
      }
      return acc;
    }
  }
}

/**
 * Expands a boolean expression's positive branches into plain queries suitable for
 * Naver News Open API (which does not natively support OR / parentheses / -exclusions).
 * Example: "(시안|서안)&중국 -채서안" -> ["시안 중국", "서안 중국"]
 */
export function toNaverSearchQueries(
  expressionOrParsed: string | ParsedKeywordExpression,
  maxQueries = 4
): string[] {
  const parsed =
    typeof expressionOrParsed === 'string'
      ? parseKeywordExpression(expressionOrParsed)
      : expressionOrParsed;

  if (!parsed.isExpression || !parsed.valid || !parsed.ast) {
    const trimmed = parsed.raw.trim();
    return trimmed ? [trimmed] : [];
  }

  const rawClauses = expandPositiveDnf(parsed.ast, Math.max(maxQueries * 2, 8));
  const queries: string[] = [];
  const seen = new Set<string>();

  for (const clause of rawClauses) {
    const cleaned = clause.map((t) => t.trim()).filter(Boolean);
    if (cleaned.length === 0) continue;
    const queryStr = cleaned.join(' ');
    const key = queryStr.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push(queryStr);
    if (queries.length >= maxQueries) break;
  }

  return queries;
}

function buildPreviewTokens(node: ExprNode, tokens: ExpressionPreviewToken[]): void {
  switch (node.type) {
    case 'term':
      tokens.push({ kind: 'term', text: node.value });
      return;
    case 'not':
      if (node.child.type === 'term') {
        tokens.push({ kind: 'exclude', text: node.child.value });
      } else {
        tokens.push({ kind: 'op', text: '제외' });
        tokens.push({ kind: 'paren', text: '(' });
        buildPreviewTokens(node.child, tokens);
        tokens.push({ kind: 'paren', text: ')' });
      }
      return;
    case 'or':
      node.children.forEach((child, idx) => {
        if (idx > 0) tokens.push({ kind: 'op', text: '또는' });
        if (child.type === 'and') {
          tokens.push({ kind: 'paren', text: '(' });
          buildPreviewTokens(child, tokens);
          tokens.push({ kind: 'paren', text: ')' });
        } else {
          buildPreviewTokens(child, tokens);
        }
      });
      return;
    case 'and': {
      const positives = node.children.filter((c) => c.type !== 'not');
      const negatives = node.children.filter((c) => c.type === 'not');
      positives.forEach((child, idx) => {
        if (idx > 0) tokens.push({ kind: 'op', text: '그리고' });
        if (child.type === 'or') {
          tokens.push({ kind: 'paren', text: '(' });
          buildPreviewTokens(child, tokens);
          tokens.push({ kind: 'paren', text: ')' });
        } else {
          buildPreviewTokens(child, tokens);
        }
      });
      negatives.forEach((child) => {
        buildPreviewTokens(child, tokens);
      });
      return;
    }
  }
}

/**
 * Produces structured tokens for rendering a human-readable live preview of a boolean expression.
 */
export function buildExpressionPreviewTokens(
  expressionOrParsed: string | ParsedKeywordExpression
): ExpressionPreviewToken[] {
  const parsed =
    typeof expressionOrParsed === 'string'
      ? parseKeywordExpression(expressionOrParsed)
      : expressionOrParsed;

  if (!parsed.isExpression || !parsed.valid || !parsed.ast) {
    return [];
  }

  const tokens: ExpressionPreviewToken[] = [];
  buildPreviewTokens(parsed.ast, tokens);
  return tokens;
}
