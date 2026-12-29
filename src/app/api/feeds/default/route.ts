import { NextResponse } from 'next/server';
import type { Article, SourceStatus } from '@/domain/types';
import { applyCachedKeywordsToArticles } from '@/server/ai-keyword-extractor';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { applyCachedMetaToArticles } from '@/server/og-enricher';
import { fetchArxivArticles } from '@/server/sources/arxiv';
import {
  fetchGlobalDirectRssArticles,
  fetchKoreanDirectRssArticles,
} from '@/server/sources/direct-rss';
import {
  fetchDefaultEnglishTopHeadlines,
  fetchDefaultKoreanTechArticles,
  fetchDefaultKoreanTopHeadlines,
} from '@/server/sources/google-news';
import { fetchHackerNewsArticles } from '@/server/sources/hacker-news';
import { fetchQuantaArticles } from '@/server/sources/quanta';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

function toSourceResult(settled: PromiseSettledResult<Article[]>): {
  articles: Article[];
  status: SourceStatus;
} {
  if (settled.status === 'fulfilled') {
    return {
      articles: settled.value,
      status: { ok: true, count: settled.value.length },
    };
  }
  return {
    articles: [],
    status: {
      ok: false,
      count: 0,
      error: settled.reason instanceof Error ? settled.reason.message : 'Unknown upstream error',
    },
  };
}

/**
 * GET /api/feeds/default — Aggregates official KR/Global RSS feeds (with direct URLs, summaries, and thumbnails)
 * alongside Google News headlines, Hacker News, arXiv, and Quanta Magazine, hydrated with SQLite caches.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  const { searchParams } = new URL(request.url);
  const bypassCache = searchParams.get('refresh') === '1';

  const [
    koreanRssSettled,
    globalRssSettled,
    googleKoTopSettled,
    googleEnTopSettled,
    googleKoSettled,
    hnSettled,
    arxivSettled,
    quantaSettled,
  ] = await Promise.allSettled([
    fetchKoreanDirectRssArticles(bypassCache),
    fetchGlobalDirectRssArticles(bypassCache),
    fetchDefaultKoreanTopHeadlines(bypassCache),
    fetchDefaultEnglishTopHeadlines(bypassCache),
    fetchDefaultKoreanTechArticles(bypassCache),
    fetchHackerNewsArticles(bypassCache),
    fetchArxivArticles(bypassCache),
    fetchQuantaArticles(bypassCache),
  ]);

  const koreanRss = toSourceResult(koreanRssSettled);
  const globalRss = toSourceResult(globalRssSettled);
  const googleNewsKoTop = toSourceResult(googleKoTopSettled);
  const googleNewsEnTop = toSourceResult(googleEnTopSettled);
  const googleNewsKo = toSourceResult(googleKoSettled);
  const hn = toSourceResult(hnSettled);
  const arxiv = toSourceResult(arxivSettled);
  const quanta = toSourceResult(quantaSettled);

  const repo = getServerRepository();
  const mergedWithMeta = applyCachedMetaToArticles(
    [
      ...koreanRss.articles,
      ...globalRss.articles,
      ...hn.articles,
      ...quanta.articles,
      ...googleNewsKoTop.articles,
      ...googleNewsEnTop.articles,
      ...googleNewsKo.articles,
      ...arxiv.articles,
    ],
    repo
  );
  const mergedArticles = applyCachedKeywordsToArticles(mergedWithMeta, repo);

  const body = {
    articles: mergedArticles,
    sourceStatuses: {
      hn: hn.status,
      arxiv: arxiv.status,
      quanta: quanta.status,
      googleNewsKo: googleNewsKo.status,
      googleNewsKoTop: googleNewsKoTop.status,
      googleNewsEnTop: googleNewsEnTop.status,
      koreanRss: koreanRss.status,
      globalRss: globalRss.status,
    },
    fetchedAt: new Date().toISOString(),
  };

  const response = NextResponse.json(body, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
}
