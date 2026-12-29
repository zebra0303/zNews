import { NextResponse, type NextRequest } from 'next/server';
import {
  createLoginSession,
  hashSessionToken,
  isSecureRequest,
  resolveAppOrigin,
} from '@/server/auth';
import {
  buildAndroidCallbackUrl,
  buildAndroidIntentCallbackUrl,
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

function clearOAuthCookie(response: NextResponse, secure: boolean): NextResponse {
  response.cookies.set(GOOGLE_OAUTH_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/api/auth/google',
    maxAge: 0,
  });
  return response;
}

function redirectWithClearedOAuthCookie(url: string, secure: boolean): NextResponse {
  const response = NextResponse.redirect(url, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  return clearOAuthCookie(response, secure);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeJsString(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

/**
 * Returns a lightweight Android handoff page (`200 OK`) that auto-triggers the deep link
 * AND provides an explicit `intent://` user-gesture button so browsers (Chrome Custom Tabs,
 * Samsung Internet) that block automatic custom-scheme redirects after async Google sign-in
 * still hand off cleanly to `MainActivity`.
 */
function androidBridgeWithClearedOAuthCookie(
  params: { code?: string; error?: string },
  secure: boolean
): NextResponse {
  const deepLinkUrl = buildAndroidCallbackUrl(params);
  const intentUrl = buildAndroidIntentCallbackUrl(params);
  const isSuccess = Boolean(params.code);
  const title = isSuccess ? 'Google 로그인 완료' : 'Google 로그인을 완료할 수 없습니다';
  const description = isSuccess
    ? '아래 버튼을 누르거나 상단 닫기(×)를 누르면 zNews 앱으로 자동 로그인됩니다.'
    : '아래 버튼을 눌러 zNews 앱으로 돌아가 다시 시도해 주세요.';

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="referrer" content="no-referrer" />
  <title>${escapeHtml(title)} — zNews</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #faf9f6;
      color: #18181b;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #0b0c0f; color: #f4f4f5; }
      .card { background: #12141a; border-color: #27272a; }
      .desc { color: #a1a1aa; }
      .secondary { color: #a5b4fc; }
    }
    .card {
      width: 100%;
      max-width: 380px;
      background: #ffffff;
      border: 1px solid #e7e5e4;
      border-radius: 20px;
      padding: 28px 24px;
      text-align: center;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
    }
    .badge {
      width: 48px;
      height: 48px;
      margin: 0 auto 16px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
      font-weight: 800;
      color: #ffffff;
      background: ${isSuccess ? 'linear-gradient(135deg,#4f46e5,#7c3aed)' : '#e11d48'};
    }
    h1 { margin: 0 0 8px; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
    .desc { margin: 0 0 22px; font-size: 13px; line-height: 1.6; color: #57534e; }
    .primary {
      display: block;
      width: 100%;
      padding: 14px 18px;
      border-radius: 14px;
      background: #4f46e5;
      color: #ffffff;
      text-decoration: none;
      font-size: 15px;
      font-weight: 700;
    }
    .secondary {
      display: inline-block;
      margin-top: 14px;
      font-size: 12px;
      font-weight: 600;
      color: #4f46e5;
      text-decoration: underline;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge" aria-hidden="true">${isSuccess ? '✓' : '!'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p class="desc">${escapeHtml(description)}</p>
    <a class="primary" href="${escapeHtml(intentUrl)}">zNews 앱으로 돌아가기</a>
    <a class="secondary" href="${escapeHtml(deepLinkUrl)}">앱이 열리지 않으면 여기를 눌러주세요</a>
  </main>
  <script>
    (function () {
      var deepLink = ${serializeJsString(deepLinkUrl)};
      try {
        window.location.replace(deepLink);
      } catch (e) {}
    })();
  </script>
</body>
</html>`;

  const response = new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    },
  });
  return clearOAuthCookie(response, secure);
}

export async function GET(request: NextRequest) {
  const origin = resolveAppOrigin(request);
  const secure = isSecureRequest(request);
  const cookieValue = request.cookies.get(GOOGLE_OAUTH_COOKIE_NAME)?.value;
  const fallbackClient = peekOAuthClientFromCookie(cookieValue);

  const errorRedirect = (client: OAuthClientType, errorCode: string) =>
    client === 'android'
      ? androidBridgeWithClearedOAuthCookie({ error: errorCode }, secure)
      : redirectWithClearedOAuthCookie(`${origin}/login?error=${errorCode}`, secure);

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
      return androidBridgeWithClearedOAuthCookie({ code: transferCode }, secure);
    }

    const response = redirectWithClearedOAuthCookie(`${origin}${verifiedState.returnTo}`, secure);
    createLoginSession(user.id, response, request, repo);
    return response;
  } catch {
    return errorRedirect(verifiedState.client, 'google_failed');
  }
}
