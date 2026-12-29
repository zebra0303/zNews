import { NextResponse, type NextRequest } from 'next/server';
import {
  clearSessionCookie,
  extractSessionCookieFromRequest,
  hashSessionToken,
  isSecureRequest,
} from '@/server/auth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rawToken = extractSessionCookieFromRequest(request);
  if (rawToken) {
    getServerRepository().deleteSessionByTokenHash(hashSessionToken(rawToken));
  }

  const response = NextResponse.json(
    { ok: true, authenticated: false, user: null },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  clearSessionCookie(response, isSecureRequest(request));
  return response;
}
