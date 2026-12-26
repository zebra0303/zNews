'use client';

import { AlertCircle, HelpCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildExpressionPreviewTokens,
  isKeywordExpression,
  parseKeywordExpression,
  type ExpressionPreviewToken,
} from '@/domain/keywords/query-expression';

export interface KeywordExpressionPreviewProps {
  value: string;
  /** When true, splits by comma/newline and previews the active expression segment(s). */
  allowCommaList?: boolean;
  className?: string;
}

function renderToken(token: ExpressionPreviewToken, index: number) {
  if (token.kind === 'term') {
    return (
      <span
        key={index}
        className="inline-flex items-center rounded bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200"
      >
        {token.text}
      </span>
    );
  }
  if (token.kind === 'exclude') {
    return (
      <span
        key={index}
        className="inline-flex items-center rounded bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-400/20 dark:text-rose-200"
      >
        제외:{token.text}
      </span>
    );
  }
  if (token.kind === 'paren') {
    return (
      <span
        key={index}
        className="font-mono text-[11px] font-bold text-zinc-400 dark:text-zinc-500"
      >
        {token.text}
      </span>
    );
  }
  return (
    <span key={index} className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
      {token.text}
    </span>
  );
}

/**
 * Renders a compact live interpretation preview (or syntax error hint) whenever the user types
 * boolean operators (`|`, `&`, `+`, `-`, `(...)`, `"..."`). Renders nothing for plain keywords.
 */
export function KeywordExpressionPreview({
  value,
  allowCommaList = false,
  className = '',
}: KeywordExpressionPreviewProps) {
  const analysis = useMemo(() => {
    const trimmed = value.trim();
    if (!trimmed) return null;

    const segments = allowCommaList
      ? trimmed
          .split(/[,\n，]+/)
          .map((part) => part.trim())
          .filter(Boolean)
      : [trimmed];

    const parsedSegments = segments.map((segment) => parseKeywordExpression(segment));
    const exprSegments = parsedSegments.filter((item) => item.isExpression);
    if (exprSegments.length === 0) return null;

    const firstInvalid = exprSegments.find((item) => !item.valid);
    if (firstInvalid) {
      return {
        valid: false as const,
        error: firstInvalid.error ?? '검색 조건식 문법을 확인해 주세요.',
      };
    }

    // Preview the last typed expression segment for clarity
    const target = exprSegments[exprSegments.length - 1];
    return {
      valid: true as const,
      tokens: buildExpressionPreviewTokens(target),
      extraCount: exprSegments.length - 1,
    };
  }, [value, allowCommaList]);

  if (!analysis) return null;

  if (!analysis.valid) {
    return (
      <div
        aria-live="polite"
        className={`flex items-start gap-1.5 rounded-lg border border-amber-200/90 bg-amber-50/90 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200 ${className}`}
      >
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{analysis.error}</span>
      </div>
    );
  }

  return (
    <div
      aria-live="polite"
      className={`flex flex-wrap items-center gap-1 rounded-lg border border-indigo-200/70 bg-indigo-50/60 px-2.5 py-1.5 dark:border-indigo-400/25 dark:bg-indigo-500/10 ${className}`}
    >
      <span className="mr-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
        조건식 해석
      </span>
      {analysis.tokens.map((token, idx) => renderToken(token, idx))}
      {analysis.extraCount > 0 && (
        <span className="ml-1 text-[10px] text-zinc-500 dark:text-zinc-400">
          외 {analysis.extraCount}건
        </span>
      )}
    </div>
  );
}

export interface KeywordSyntaxHelpProps {
  onInsertExample?: (example: string) => void;
  className?: string;
}

const EXAMPLE_EXPRESSION = '(시안|서안)&중국 -채서안';

/**
 * Compact collapsible syntax guide for boolean keyword registration.
 */
export function KeywordSyntaxHelp({ onInsertExample, className = '' }: KeywordSyntaxHelpProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition-colors hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-300"
      >
        <HelpCircle className="h-3 w-3" aria-hidden="true" />
        <span>조건식 기호 안내</span>
      </button>

      {open && (
        <div className="mt-1.5 space-y-1.5 rounded-lg border border-zinc-200/90 bg-zinc-50/90 p-2.5 text-[11px] leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-300">
          <div className="flex flex-wrap gap-x-2.5 gap-y-1">
            <span>
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                |
              </code>{' '}
              또는(OR)
            </span>
            <span>
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                &amp;
              </code>{' '}
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                +
              </code>{' '}
              필수(AND)
            </span>
            <span>
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                -
              </code>{' '}
              제외(NOT)
            </span>
            <span>
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                ()
              </code>{' '}
              그룹
            </span>
            <span>
              <code className="rounded bg-zinc-200/80 px-1 font-mono font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                &quot;...&quot;
              </code>{' '}
              구문
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
            <span>예시:</span>
            {onInsertExample ? (
              <button
                type="button"
                onClick={() => onInsertExample(EXAMPLE_EXPRESSION)}
                className="rounded border border-indigo-200 bg-white px-1.5 py-0.5 font-mono font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 dark:border-indigo-400/30 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-indigo-500/15"
              >
                {EXAMPLE_EXPRESSION}
              </button>
            ) : (
              <code className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-indigo-700 dark:bg-zinc-900 dark:text-indigo-300">
                {EXAMPLE_EXPRESSION}
              </code>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Formats a plain keyword or boolean expression label with a compact "조건식" badge when applicable.
 */
export function KeywordLabelBadge({
  label,
  className = '',
}: {
  label: string;
  className?: string;
}) {
  const isExpr = isKeywordExpression(label);
  const tooltip = useMemo(() => {
    if (!isExpr) return undefined;
    const tokens = buildExpressionPreviewTokens(label);
    if (tokens.length === 0) return label;
    return tokens.map((t) => (t.kind === 'exclude' ? `제외(${t.text})` : t.text)).join(' ');
  }, [isExpr, label]);

  if (!isExpr) {
    return <span className={className}>{label}</span>;
  }

  return (
    <span title={tooltip} className="inline-flex min-w-0 items-center gap-1">
      <span className="shrink-0 rounded bg-violet-100 px-1 py-0.5 text-[10px] font-bold text-violet-700 dark:bg-violet-500/20 dark:text-violet-200">
        조건식
      </span>
      <span className={className}>{label}</span>
    </span>
  );
}
