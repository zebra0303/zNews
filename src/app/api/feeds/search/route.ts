import { NextResponse } from 'next/server';
import type { ArticleLanguage, SearchFeedsResponse } from '@/domain/types';
import { applyCachedKeywordsToArticles } from '@/server/ai-keyword-extractor';
import { fetchGoogleNewsSearch } from '@/server/sources/google-news';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

function isValidLanguage(value: string | null): value is ArticleLanguage {
  return value === 'ko' || value === 'en';
}

/**
 * GET /api/feeds/search?q=...&lang=ko|en — Searches Google News RSS with validated query & language.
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
    const rawArticles = await fetchGoogleNewsSearch(query, langParam, bypassCache);
    const articles = applyCachedKeywordsToArticles(rawArticles, getServerRepository());
    return NextResponse.json({
      query,
      lang: langParam,
      articles,
      fetchedAt: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upstream Google News search failed',
      },
      { status: 502 }
    );
  }
}
