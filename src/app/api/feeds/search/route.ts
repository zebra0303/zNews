import { NextResponse } from 'next/server';
import {
  MAX_EXPRESSION_LENGTH,
  type ParsedKeywordExpression,
  matchesKeywordExpression,
  parseKeywordExpression,
  toGoogleNewsQuery,
  toNaverSearchQueries,
} from '@/domain/keywords/query-expression';
import { deduplicateArticles } from '@/domain/scoring/feed-ranker';
import type { Article, ArticleLanguage } from '@/domain/types';
import { applyCachedKeywordsToArticles } from '@/server/ai-keyword-extractor';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { applyCachedMetaToArticles } from '@/server/og-enricher';
import { fetchGoogleNewsSearch } from '@/server/sources/google-news';
import { fetchNaverNewsSearch, isNaverNewsConfigured } from '@/server/sources/naver-news';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const MAX_EXPRESSION_RESULTS = 12;
const MIN_NAVER_EXPRESSION_RESULTS_BEFORE_GOOGLE_SUPPLEMENT = 5;

function isValidLanguage(value: string | null): value is ArticleLanguage {
  return value === 'ko' || value === 'en';
}

function sortByLatestPublished(articles: Article[]): Article[] {
  return [...articles].sort((a, b) => {
    const ta = Date.parse(a.publishedAt);
    const tb = Date.parse(b.publishedAt);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

async function searchWithBooleanExpression(
  parsed: ParsedKeywordExpression,
  rawQuery: string,
  lang: ArticleLanguage,
  bypassCache: boolean,
  repo: ReturnType<typeof getServerRepository>
): Promise<Article[]> {
  const candidates: Article[] = [];
  let naverErrored = false;

  if (lang === 'ko' && isNaverNewsConfigured()) {
    const subQueries = toNaverSearchQueries(parsed, 4);
    const results = await Promise.allSettled(
      subQueries.map((subQuery) =>
        fetchNaverNewsSearch(subQuery, bypassCache, undefined, {
          originKeyword: rawQuery,
          display: 25,
          limit: 25,
        })
      )
    );
    let anyFulfilled = false;
    for (const res of results) {
      if (res.status === 'fulfilled') {
        anyFulfilled = true;
        candidates.push(...res.value);
      }
    }
    if (!anyFulfilled && results.length > 0) {
      naverErrored = true;
    }
  }

  const hydratedNaver = applyCachedMetaToArticles(deduplicateArticles(candidates), repo);
  const matchedNaver = hydratedNaver.filter((article) => matchesKeywordExpression(article, parsed));

  // Use Google News RSS (which supports native OR / parentheses / -exclusions)
  // for English, when Naver is unconfigured/failed, or when Naver returned few strict matches.
  const shouldFetchGoogle =
    lang !== 'ko' ||
    !isNaverNewsConfigured() ||
    naverErrored ||
    matchedNaver.length < MIN_NAVER_EXPRESSION_RESULTS_BEFORE_GOOGLE_SUPPLEMENT;

  let merged = matchedNaver;
  if (shouldFetchGoogle) {
    const googleQuery = toGoogleNewsQuery(parsed);
    try {
      const googleRaw = await fetchGoogleNewsSearch(googleQuery, lang, bypassCache, {
        originKeyword: rawQuery,
        limit: 25,
      });
      const hydratedGoogle = applyCachedMetaToArticles(googleRaw, repo);
      const matchedGoogle = hydratedGoogle.filter((article) =>
        matchesKeywordExpression(article, parsed)
      );
      merged = deduplicateArticles([...matchedNaver, ...matchedGoogle]);
    } catch (error) {
      if (matchedNaver.length === 0) {
        throw error;
      }
    }
  }

  return sortByLatestPublished(merged).slice(0, MAX_EXPRESSION_RESULTS);
}

/**
 * GET /api/feeds/search?q=...&lang=ko|en — Searches Naver News API (for Korean when configured)
 * with automatic fallback/supplement via Google News RSS, supporting boolean expressions
 * (`|`, `&`, `+`, `-`, `(...)`, `"..."`) with strict AST post-filtering.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') ?? '').trim();
  const langParam = searchParams.get('lang');
  const bypassCache = searchParams.get('refresh') === '1';

  if (query.length < 1 || query.length > MAX_EXPRESSION_LENGTH) {
    return NextResponse.json(
      { error: `Query parameter "q" must be between 1 and ${MAX_EXPRESSION_LENGTH} characters.` },
      { status: 400 }
    );
  }

  if (!isValidLanguage(langParam)) {
    return NextResponse.json(
      { error: 'Query parameter "lang" must be "ko" or "en".' },
      { status: 400 }
    );
  }

  const parsed = parseKeywordExpression(query);
  if (parsed.isExpression && !parsed.valid) {
    return NextResponse.json(
      { error: parsed.error ?? 'Invalid boolean search expression.' },
      { status: 400 }
    );
  }

  try {
    const repo = getServerRepository();
    let hydratedArticles: Article[];

    if (parsed.isExpression) {
      hydratedArticles = await searchWithBooleanExpression(
        parsed,
        query,
        langParam,
        bypassCache,
        repo
      );
    } else {
      let rawArticles: Article[] = [];
      if (langParam === 'ko' && isNaverNewsConfigured()) {
        try {
          rawArticles = await fetchNaverNewsSearch(query, bypassCache);
        } catch {
          rawArticles = [];
        }
      }
      if (rawArticles.length === 0) {
        rawArticles = await fetchGoogleNewsSearch(query, langParam, bypassCache);
      }
      hydratedArticles = applyCachedMetaToArticles(rawArticles, repo);
    }

    const articles = applyCachedKeywordsToArticles(hydratedArticles, repo);
    const response = NextResponse.json(
      {
        query,
        lang: langParam,
        articles,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
    return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upstream news search failed',
      },
      { status: 502 }
    );
  }
}
