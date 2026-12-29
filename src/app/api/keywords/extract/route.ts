import { NextResponse, type NextRequest } from 'next/server';
import { extractArticleKeywordsWithAI } from '@/server/ai-keyword-extractor';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

interface ExtractRequestBody {
  articleId?: unknown;
  title?: unknown;
  summary?: unknown;
  url?: unknown;
  language?: unknown;
  maxKeywords?: unknown;
}

export async function POST(request: NextRequest) {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  let body: ExtractRequestBody;
  try {
    body = (await request.json()) as ExtractRequestBody;
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  if (typeof body?.title !== 'string' || !body.title.trim()) {
    return NextResponse.json({ error: 'A non-empty article title is required.' }, { status: 400 });
  }

  try {
    const repo = getServerRepository();
    const result = await extractArticleKeywordsWithAI(
      {
        articleId: typeof body.articleId === 'string' ? body.articleId : undefined,
        title: body.title,
        summary: typeof body.summary === 'string' ? body.summary : undefined,
        url: typeof body.url === 'string' ? body.url : undefined,
        language: body.language === 'ko' || body.language === 'en' ? body.language : undefined,
        maxKeywords:
          typeof body.maxKeywords === 'number' && Number.isFinite(body.maxKeywords)
            ? body.maxKeywords
            : undefined,
      },
      { repo }
    );

    const response = NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
    return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Keyword extraction failed.' },
      { status: 500 }
    );
  }
}
