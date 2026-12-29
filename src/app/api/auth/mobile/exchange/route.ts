import { NextResponse, type NextRequest } from 'next/server';
import { sanitizeReturnTo } from '@/domain/auth';
import {
  createLoginSession,
  extractSessionCookieFromRequest,
  getAuthenticatedSessionFromCookie,
  hashSessionToken,
  resolveAppOrigin,
} from '@/server/auth';
import { computeNonceChallenge, verifyNonceChallenge } from '@/server/google-oauth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const TOKEN_PARAM_RE = /^[A-Za-z0-9_-]{16,128}$/;

function noStoreRedirect(url: string, status: 302 | 303): NextResponse {
  const response = NextResponse.redirect(url, { status });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

function handleMobileExchange(
  request: NextRequest,
  code: string,
  nonce: string,
  mode: string,
  redirectStatus: 302 | 303
): NextResponse {
  const origin = resolveAppOrigin(request);
  const repo = getServerRepository();

  const fallbackInvalidRedirect = (silentOnCancel = false) => {
    // If the WebView navigated back onto a consumed exchange URL while already signed in,
    // send the user cleanly to the feed instead of showing an error.
    const existingSession = getAuthenticatedSessionFromCookie(
      extractSessionCookieFromRequest(request),
      repo
    );
    if (existingSession) {
      return noStoreRedirect(`${origin}/`, redirectStatus);
    }
    return noStoreRedirect(
      silentOnCancel ? `${origin}/login` : `${origin}/login?error=google_state_invalid`,
      redirectStatus
    );
  };

  // Automatic onResume fallback: when the browser blocked custom-scheme deep links and the
  // user closed the Custom Tab, exchange using the app-held 256-bit nonce verifier directly.
  if (mode === 'resume' && !code) {
    if (!TOKEN_PARAM_RE.test(nonce)) {
      return fallbackInvalidRedirect(true);
    }
    const consumedByNonce = repo.consumeAuthTransferCodeByNonceChallenge(
      computeNonceChallenge(nonce)
    );
    if (!consumedByNonce) {
      return fallbackInvalidRedirect(true);
    }
    const response = noStoreRedirect(
      `${origin}${sanitizeReturnTo(consumedByNonce.returnTo)}`,
      redirectStatus
    );
    createLoginSession(consumedByNonce.userId, response, request, repo);
    return response;
  }

  if (!TOKEN_PARAM_RE.test(code) || !TOKEN_PARAM_RE.test(nonce)) {
    return fallbackInvalidRedirect();
  }

  const consumed = repo.consumeAuthTransferCode(hashSessionToken(code));
  if (!consumed || !verifyNonceChallenge(nonce, consumed.nonceChallenge)) {
    return fallbackInvalidRedirect();
  }

  const response = noStoreRedirect(
    `${origin}${sanitizeReturnTo(consumed.returnTo)}`,
    redirectStatus
  );
  createLoginSession(consumed.userId, response, request, repo);
  return response;
}

/**
 * GET /api/auth/mobile/exchange?code=<one-time-code>&nonce=<verifier>
 * Atomically consumes a transfer code issued by `/api/auth/google/callback`
 * for the Android app, verifies the app-bound `nonce_challenge`, and sets the 7-day
 * sliding `znews_session` cookie inside the app WebView.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')?.trim() ?? '';
  const nonce = request.nextUrl.searchParams.get('nonce')?.trim() ?? '';
  const mode = request.nextUrl.searchParams.get('mode')?.trim() ?? '';
  return handleMobileExchange(request, code, nonce, mode, 302);
}

/**
 * POST /api/auth/mobile/exchange
 * Preferred Android WebView `postUrl` endpoint: avoids Service Worker navigation interception
 * and HTTP caching, returning `303 See Other` so the WebView follows `Location` with GET.
 */
export async function POST(request: NextRequest) {
  let code = '';
  let nonce = '';
  let mode = '';
  const contentType = request.headers.get('content-type')?.toLowerCase() ?? '';

  try {
    if (contentType.includes('application/json')) {
      const body = (await request.json()) as { code?: unknown; nonce?: unknown; mode?: unknown };
      code = typeof body.code === 'string' ? body.code.trim() : '';
      nonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';
      mode = typeof body.mode === 'string' ? body.mode.trim() : '';
    } else {
      const rawBody = await request.text();
      const params = new URLSearchParams(rawBody);
      code = params.get('code')?.trim() ?? '';
      nonce = params.get('nonce')?.trim() ?? '';
      mode = params.get('mode')?.trim() ?? '';
    }
  } catch {
    code = '';
    nonce = '';
    mode = '';
  }

  if (!code) {
    code = request.nextUrl.searchParams.get('code')?.trim() ?? '';
  }
  if (!nonce) {
    nonce = request.nextUrl.searchParams.get('nonce')?.trim() ?? '';
  }
  if (!mode) {
    mode = request.nextUrl.searchParams.get('mode')?.trim() ?? '';
  }

  return handleMobileExchange(request, code, nonce, mode, 303);
}
