import { NextResponse, type NextRequest } from 'next/server';
import { sanitizeReturnTo } from '@/domain/auth';
import {
  createLoginSession,
  extractSessionCookieFromRequest,
  getAuthenticatedSessionFromCookie,
  hashSessionToken,
  resolveAppOrigin,
} from '@/server/auth';
import { verifyNonceChallenge } from '@/server/google-oauth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const TOKEN_PARAM_RE = /^[A-Za-z0-9_-]{16,128}$/;

function noStoreRedirect(url: string): NextResponse {
  const response = NextResponse.redirect(url);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

/**
 * GET /api/auth/mobile/exchange?code=<one-time-code>&nonce=<verifier>
 * Atomically consumes a 60-second transfer code issued by `/api/auth/google/callback`
 * for the Android app, verifies the app-bound `nonce_challenge`, and sets the 7-day
 * sliding `znews_session` cookie inside the app WebView.
 */
export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request);
  const code = request.nextUrl.searchParams.get('code')?.trim() ?? '';
  const nonce = request.nextUrl.searchParams.get('nonce')?.trim() ?? '';
  const repo = getServerRepository();

  const fallbackInvalidRedirect = () => {
    // If the WebView navigated back onto a consumed exchange URL while already signed in,
    // send the user cleanly to the feed instead of showing an error.
    const existingSession = getAuthenticatedSessionFromCookie(
      extractSessionCookieFromRequest(request),
      repo
    );
    return noStoreRedirect(
      existingSession ? `${origin}/` : `${origin}/login?error=google_state_invalid`
    );
  };

  if (!TOKEN_PARAM_RE.test(code) || !TOKEN_PARAM_RE.test(nonce)) {
    return fallbackInvalidRedirect();
  }

  const consumed = repo.consumeAuthTransferCode(hashSessionToken(code));
  if (!consumed || !verifyNonceChallenge(nonce, consumed.nonceChallenge)) {
    return fallbackInvalidRedirect();
  }

  const response = noStoreRedirect(`${origin}${sanitizeReturnTo(consumed.returnTo)}`);
  createLoginSession(consumed.userId, response, request, repo);
  return response;
}
