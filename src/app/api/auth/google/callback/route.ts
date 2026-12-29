import { NextResponse, type NextRequest } from 'next/server';
import {
  createLoginSession,
  hashSessionToken,
  isSecureRequest,
  resolveAppOrigin,
} from '@/server/auth';
import {
  buildAndroidCallbackUrl,
  exchangeGoogleCodeForProfile,
  generateMobileTransferCode,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_COOKIE_NAME,
  MOBILE_TRANSFER_CODE_TTL_MS,
  type OAuthClientType,
  peekOAuthClientFromCookie,
  resolveOrCreateGoogleUser,
  verifySignedOAuthStateCookie,
} from '@/server/google-oauth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

function redirectWithClearedOAuthCookie(url: string, secure: boolean): NextResponse {
  const response = NextResponse.redirect(url, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(GOOGLE_OAUTH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/api/auth/google',
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request);
  const secure = isSecureRequest(request);
  const cookieValue = request.cookies.get(GOOGLE_OAUTH_COOKIE_NAME)?.value;
  const fallbackClient = peekOAuthClientFromCookie(cookieValue);

  const errorRedirect = (client: OAuthClientType, errorCode: string) =>
    redirectWithClearedOAuthCookie(
      client === 'android'
        ? buildAndroidCallbackUrl({ error: errorCode })
        : `${origin}/login?error=${errorCode}`,
      secure
    );

  const config = getGoogleOAuthConfig();
  if (!config) {
    return errorRedirect(fallbackClient, 'google_not_configured');
  }

  const oauthError = request.nextUrl.searchParams.get('error');
  if (oauthError) {
    return errorRedirect(fallbackClient, 'google_cancelled');
  }

  const code = request.nextUrl.searchParams.get('code')?.trim() ?? '';
  const state = request.nextUrl.searchParams.get('state')?.trim() ?? '';

  const verifiedState = verifySignedOAuthStateCookie(cookieValue, state);
  if (!code || !verifiedState) {
    return errorRedirect(fallbackClient, 'google_state_invalid');
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const profile = await exchangeGoogleCodeForProfile({
      code,
      codeVerifier: verifiedState.codeVerifier,
      redirectUri,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    });

    if (!profile.emailVerified) {
      return errorRedirect(verifiedState.client, 'google_email_unverified');
    }

    const repo = getServerRepository();
    const user = resolveOrCreateGoogleUser(repo, profile);

    if (verifiedState.client === 'android' && verifiedState.nonceChallenge) {
      const transferCode = generateMobileTransferCode();
      repo.createAuthTransferCode({
        codeHash: hashSessionToken(transferCode),
        userId: user.id,
        nonceChallenge: verifiedState.nonceChallenge,
        returnTo: verifiedState.returnTo,
        ttlMs: MOBILE_TRANSFER_CODE_TTL_MS,
      });
      return redirectWithClearedOAuthCookie(
        buildAndroidCallbackUrl({ code: transferCode }),
        secure
      );
    }

    const response = redirectWithClearedOAuthCookie(`${origin}${verifiedState.returnTo}`, secure);
    createLoginSession(user.id, response, request, repo);
    return response;
  } catch {
    return errorRedirect(verifiedState.client, 'google_failed');
  }
}
