import { NextResponse, type NextRequest } from 'next/server';
import { sanitizeReturnTo } from '@/domain/auth';
import { isSecureRequest, resolveAppOrigin } from '@/server/auth';
import {
  buildGoogleAuthorizationUrl,
  createSignedOAuthStateCookie,
  generateOAuthState,
  generatePkcePair,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
  GOOGLE_OAUTH_COOKIE_NAME,
} from '@/server/google-oauth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request);
  const config = getGoogleOAuthConfig();
  if (!config) {
    return NextResponse.redirect(`${origin}/login?error=google_not_configured`);
  }

  const returnTo = sanitizeReturnTo(request.nextUrl.searchParams.get('next'));
  const redirectUri = `${origin}/api/auth/google/callback`;
  const state = generateOAuthState();
  const { codeVerifier, codeChallenge } = generatePkcePair();

  const authUrl = buildGoogleAuthorizationUrl({
    clientId: config.clientId,
    redirectUri,
    state,
    codeChallenge,
  });

  const signedState = createSignedOAuthStateCookie({
    state,
    codeVerifier,
    returnTo,
  });

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(GOOGLE_OAUTH_COOKIE_NAME, signedState, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/api/auth/google',
    maxAge: GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}
