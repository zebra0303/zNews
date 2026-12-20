import { NextResponse } from 'next/server';
import type { Article, DefaultFeedsResponse, SourceStatus } from '@/domain/types';
import { applyCachedKeywordsToArticles } from '@/server/ai-keyword-extractor';
import { fetchArxivArticles } from '@/server/sources/arxiv';
import { fetchDefaultKoreanTechArticles } from '@/server/sources/google-news';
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
 * GET /api/feeds/default — Aggregates Hacker News, arXiv, Quanta Magazine, and Korean tech headlines.
 */
export async function GET(request: Request): Promise<NextResponse<DefaultFeedsResponse>> {
  const { searchParams } = new URL(request.url);
  const bypassCache = searchParams.get('refresh') === '1';

  const [hnSettled, arxivSettled, quantaSettled, googleKoSettled] = await Promise.allSettled([
    fetchHackerNewsArticles(bypassCache),
    fetchArxivArticles(bypassCache),
    fetchQuantaArticles(bypassCache),
    fetchDefaultKoreanTechArticles(bypassCache),
  ]);

  const hn = toSourceResult(hnSettled);
  const arxiv = toSourceResult(arxivSettled);
  const quanta = toSourceResult(quantaSettled);
  const googleNewsKo = toSourceResult(googleKoSettled);

  const mergedArticles = applyCachedKeywordsToArticles(
    [...hn.articles, ...arxiv.articles, ...quanta.articles, ...googleNewsKo.articles],
    getServerRepository()
  );

  const body: DefaultFeedsResponse = {
    articles: mergedArticles,
    sourceStatuses: {
      hn: hn.status,
      arxiv: arxiv.status,
      quanta: quanta.status,
      googleNewsKo: googleNewsKo.status,
    },
    fetchedAt: new Date().toISOString(),
  };

  return NextResponse.json(body);
}
