import { NextResponse } from 'next/server';
import type { Article, ArticleLanguage, SearchFeedsResponse } from '@/domain/types';
import { applyCachedKeywordsToArticles } from '@/server/ai-keyword-extractor';
import { attachSlidingSessionCookieIfNeeded } from '@/server/auth';
import { applyCachedMetaToArticles } from '@/server/og-enricher';
import { fetchGoogleNewsSearch } from '@/server/sources/google-news';
import { fetchNaverNewsSearch, isNaverNewsConfigured } from '@/server/sources/naver-news';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

function isValidLanguage(value: string | null): value is ArticleLanguage {
  return value === 'ko' || value === 'en';
}

/**
 * GET /api/feeds/search?q=...&lang=ko|en — Searches Naver News API (for Korean when configured)
 * with automatic fallback to Google News RSS, hydrated with SQLite metadata & keyword caches.
 */
export async function GET(
  request: Request
): Promise<NextResponse<SearchFeedsResponse | { error: string }>> {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') ?? '').trim();
  const langParam = searchParams.get('lang');
  const bypassCache = searchParams.get('refresh') === '1';

  if (query.length < 1 || query.length > 80) {
    return NextResponse.json(
      { error: 'Query parameter "q" must be between 1 and 80 characters.' },
      { status: 400 }
    );
  }

  if (!isValidLanguage(langParam)) {
    return NextResponse.json(
      { error: 'Query parameter "lang" must be "ko" or "en".' },
      { status: 400 }
    );
  }

  try {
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

    const repo = getServerRepository();
    const withMeta = applyCachedMetaToArticles(rawArticles, repo);
    const articles = applyCachedKeywordsToArticles(withMeta, repo);
    const response = NextResponse.json({
      query,
      lang: langParam,
      articles,
      fetchedAt: new Date().toISOString(),
    });
    return attachSlidingSessionCookieIfNeeded(request, response);
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upstream news search failed',
      },
      { status: 502 }
    );
  }
}
