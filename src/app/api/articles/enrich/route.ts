import { NextResponse, type NextRequest } from 'next/server';
import type { Article, ArticleSource } from '@/domain/types';
import { sanitizeHttpUrl } from '@/domain/url';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { enrichArticlesWithOpenGraph, isEnrichableArticle } from '@/server/og-enricher';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const MAX_ENRICH_BATCH = 15;
const VALID_SOURCES = new Set<ArticleSource>([
  'hn',
  'arxiv',
  'quanta',
  'google-news-ko',
  'google-news-en',
  'naver-news',
  'korean-rss',
  'global-rss',
]);

interface EnrichArticleInput {
  id?: unknown;
  url?: unknown;
  title?: unknown;
  summary?: unknown;
  source?: unknown;
  sourceLabel?: unknown;
  imageUrl?: unknown;
}

interface EnrichRequestBody {
  articles?: unknown;
}

export interface EnrichedArticlePatch {
  imageUrl?: string;
  summary?: string;
}

export async function POST(request: NextRequest) {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  let body: EnrichRequestBody;
  try {
    body = (await request.json()) as EnrichRequestBody;
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  if (!Array.isArray(body?.articles)) {
    return NextResponse.json({ error: 'Field "articles" must be an array.' }, { status: 400 });
  }

  const candidates: Article[] = [];
  const seenIds = new Set<string>();

  for (const raw of body.articles) {
    if (candidates.length >= MAX_ENRICH_BATCH) break;
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as EnrichArticleInput;

    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const safeUrl = typeof item.url === 'string' ? sanitizeHttpUrl(item.url) : null;
    if (!id || !title || !safeUrl || seenIds.has(id)) continue;

    const summary = typeof item.summary === 'string' ? item.summary : '';
    const source: ArticleSource =
      typeof item.source === 'string' && VALID_SOURCES.has(item.source as ArticleSource)
        ? (item.source as ArticleSource)
        : 'global-rss';
    const sourceLabel =
      typeof item.sourceLabel === 'string' && item.sourceLabel.trim()
        ? item.sourceLabel.trim()
        : '';
    const imageUrl =
      typeof item.imageUrl === 'string' ? (sanitizeHttpUrl(item.imageUrl) ?? undefined) : undefined;

    const candidate: Article = {
      id,
      title,
      summary,
      url: safeUrl,
      source,
      sourceLabel,
      category: 'general',
      language: 'ko',
      publishedAt: '',
      keywords: [],
      ...(imageUrl ? { imageUrl } : {}),
    };

    if (!isEnrichableArticle(candidate)) continue;
    seenIds.add(id);
    candidates.push(candidate);
  }

  if (candidates.length === 0) {
    return NextResponse.json({ enriched: {} }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const repo = getServerRepository();
    const updated = await enrichArticlesWithOpenGraph(candidates, {
      maxArticles: MAX_ENRICH_BATCH,
      concurrency: 5,
      timeoutMs: 3500,
      repo,
    });

    const enriched: Record<string, EnrichedArticlePatch> = {};
    for (let i = 0; i < candidates.length; i += 1) {
      const before = candidates[i];
      const after = updated[i];
      const patch: EnrichedArticlePatch = {};

      if (after.imageUrl && after.imageUrl !== before.imageUrl) {
        patch.imageUrl = after.imageUrl;
      }
      if (after.summary && after.summary !== before.summary) {
        patch.summary = after.summary;
      }

      if (patch.imageUrl || patch.summary) {
        enriched[before.id] = patch;
      }
    }

    const response = NextResponse.json(
      { enriched },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
    return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Article enrichment failed.' },
      { status: 500 }
    );
  }
}
