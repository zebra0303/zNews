import { NextResponse } from 'next/server';
import {
  type ExtractedReaderContent,
  fetchArticleReaderContent,
  type ReaderArticleInput,
} from '@/server/article-reader';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const MAX_READER_BATCH = 10;
const READER_CONCURRENCY = 3;

interface ReaderRequestBody {
  articles?: Array<{
    id?: unknown;
    url?: unknown;
    title?: unknown;
    summary?: unknown;
    imageUrl?: unknown;
  }>;
}

/**
 * POST /api/articles/reader — Extracts clean, XSS-safe plain-text reader content
 * for 1..10 articles so clients (PWA & Android mobile app) can store and read them offline.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  let body: ReaderRequestBody;
  try {
    body = (await request.json()) as ReaderRequestBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (!Array.isArray(body.articles) || body.articles.length === 0) {
    return NextResponse.json({ error: 'articles array is required.' }, { status: 400 });
  }

  const validInputs: ReaderArticleInput[] = [];
  const seen = new Set<string>();

  for (const raw of body.articles) {
    if (validInputs.length >= MAX_READER_BATCH) break;
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const url = typeof raw.url === 'string' ? raw.url.trim() : '';
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!id || !url || !title || seen.has(id)) continue;
    seen.add(id);

    validInputs.push({
      id,
      url,
      title,
      summary: typeof raw.summary === 'string' ? raw.summary : undefined,
      imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : undefined,
    });
  }

  if (validInputs.length === 0) {
    return NextResponse.json({ contents: {} });
  }

  const repo = getServerRepository();
  const contents: Record<string, ExtractedReaderContent> = {};

  let cursor = 0;
  const workerCount = Math.min(READER_CONCURRENCY, validInputs.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < validInputs.length) {
        const current = validInputs[cursor];
        cursor += 1;
        contents[current.id] = await fetchArticleReaderContent(current, { repo });
      }
    })
  );

  const response = NextResponse.json(
    { contents },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
  return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
}
