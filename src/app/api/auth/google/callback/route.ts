import { NextResponse, type NextRequest } from 'next/server';
import { createLoginSession, isSecureRequest, resolveAppOrigin } from '@/server/auth';
import {
  exchangeGoogleCodeForProfile,
  getGoogleOAuthConfig,
  GOOGLE_OAUTH_COOKIE_NAME,
  resolveOrCreateGoogleUser,
  verifySignedOAuthStateCookie,
} from '@/server/google-oauth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

function redirectWithClearedOAuthCookie(url: string, secure: boolean): NextResponse {
  const response = NextResponse.redirect(url);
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
  const config = getGoogleOAuthConfig();

  if (!config) {
    return redirectWithClearedOAuthCookie(`${origin}/login?error=google_not_configured`, secure);
  }

  const oauthError = request.nextUrl.searchParams.get('error');
  if (oauthError) {
    return redirectWithClearedOAuthCookie(`${origin}/login?error=google_cancelled`, secure);
  }

  const code = request.nextUrl.searchParams.get('code')?.trim() ?? '';
  const state = request.nextUrl.searchParams.get('state')?.trim() ?? '';
  const cookieValue = request.cookies.get(GOOGLE_OAUTH_COOKIE_NAME)?.value;

  const verifiedState = verifySignedOAuthStateCookie(cookieValue, state);
  if (!code || !verifiedState) {
    return redirectWithClearedOAuthCookie(`${origin}/login?error=google_state_invalid`, secure);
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
      return redirectWithClearedOAuthCookie(
        `${origin}/login?error=google_email_unverified`,
        secure
      );
    }

    const repo = getServerRepository();
    const user = resolveOrCreateGoogleUser(repo, profile);
    const response = redirectWithClearedOAuthCookie(`${origin}${verifiedState.returnTo}`, secure);
    createLoginSession(user.id, response, request, repo);
    return response;
  } catch {
    return redirectWithClearedOAuthCookie(`${origin}/login?error=google_failed`, secure);
  }
}
