import { NextResponse, type NextRequest } from 'next/server';
import { extractArticleKeywordsWithAI } from '@/server/ai-keyword-extractor';
import { attachSlidingSessionCookieIfNeeded, getAuthStatusFromRequest } from '@/server/auth';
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
  const auth = getAuthStatusFromRequest(request);
  if (auth.authEnabled && !auth.authenticated) {
    return NextResponse.json(
      { error: '관리자 로그인이 필요합니다.', code: 'AUTH_REQUIRED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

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
      { repo: getServerRepository() }
    );

    const response = NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
    return attachSlidingSessionCookieIfNeeded(request, response);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Keyword extraction failed.' },
      { status: 500 }
    );
  }
}
