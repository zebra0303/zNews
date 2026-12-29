import { NextResponse, type NextRequest } from 'next/server';
import type { AuthSessionResponse } from '@/domain/auth';
import {
  applySlidingSessionIfNeeded,
  clearSessionCookie,
  extractSessionCookieFromRequest,
  getAuthenticatedSessionFromCookie,
  isSecureRequest,
} from '@/server/auth';
import { isGoogleOAuthConfigured } from '@/server/google-oauth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rawCookie = extractSessionCookieFromRequest(request);
  const googleAuthEnabled = isGoogleOAuthConfigured();
  const auth = getAuthenticatedSessionFromCookie(rawCookie);

  if (!auth) {
    const body: AuthSessionResponse = {
      authenticated: false,
      user: null,
      googleAuthEnabled,
    };
    const response = NextResponse.json(body, {
      headers: { 'Cache-Control': 'no-store' },
    });
    if (rawCookie) {
      clearSessionCookie(response, isSecureRequest(request));
    }
    return response;
  }

  const body: AuthSessionResponse = {
    authenticated: true,
    user: auth.user,
    googleAuthEnabled,
  };
  const response = NextResponse.json(body, {
    headers: { 'Cache-Control': 'no-store' },
  });
  return applySlidingSessionIfNeeded(request, response, auth);
}
