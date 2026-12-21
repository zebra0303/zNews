import { NextResponse, type NextRequest } from 'next/server';
import { isAuthEnabled, isSecureRequest, SESSION_COOKIE_NAME } from '@/server/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const authEnabled = isAuthEnabled();
  const response = NextResponse.json(
    { ok: true, authEnabled, authenticated: !authEnabled },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/',
    maxAge: 0,
  });
  return response;
}
