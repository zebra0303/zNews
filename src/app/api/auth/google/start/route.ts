import { NextResponse, type NextRequest } from 'next/server';
import { sanitizeReturnTo } from '@/domain/auth';
import { isSecureRequest, resolveAppOrigin } from '@/server/auth';
import {
  buildAndroidCallbackUrl,
  buildGoogleAuthorizationUrl,
  createSignedOAuthStateCookie,
  generateOAuthState,
  generatePkcePair,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
  GOOGLE_OAUTH_COOKIE_NAME,
  isValidNonceChallenge,
  type OAuthClientType,
} from '@/server/google-oauth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request);
  const client: OAuthClientType =
    request.nextUrl.searchParams.get('client') === 'android' ? 'android' : 'web';
  const nonceChallenge = request.nextUrl.searchParams.get('nonce_challenge')?.trim();

  const config = getGoogleOAuthConfig();
  if (!config) {
    const target =
      client === 'android'
        ? buildAndroidCallbackUrl({ error: 'google_not_configured' })
        : `${origin}/login?error=google_not_configured`;
    const response = NextResponse.redirect(target, { status: 302 });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  if (client === 'android' && !isValidNonceChallenge(nonceChallenge)) {
    const response = NextResponse.redirect(
      buildAndroidCallbackUrl({ error: 'google_state_invalid' }),
      { status: 302 }
    );
    response.headers.set('Cache-Control', 'no-store');
    return response;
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
    client,
    ...(client === 'android' ? { nonceChallenge } : {}),
  });

  const response = NextResponse.redirect(authUrl, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(GOOGLE_OAUTH_COOKIE_NAME, signedState, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/api/auth/google',
    maxAge: GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}
