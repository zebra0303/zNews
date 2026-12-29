import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { POST as enrichRoute } from '@/app/api/articles/enrich/route';
import { POST as readerRoute } from '@/app/api/articles/reader/route';
import { GET as googleCallbackRoute } from '@/app/api/auth/google/callback/route';
import { GET as googleStartRoute } from '@/app/api/auth/google/start/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import {
  GET as mobileExchangeRoute,
  POST as mobileExchangePostRoute,
} from '@/app/api/auth/mobile/exchange/route';
import { POST as passwordRoute } from '@/app/api/auth/password/route';
import { GET as sessionRoute } from '@/app/api/auth/session/route';
import { POST as signupRoute } from '@/app/api/auth/signup/route';
import { GET as defaultFeedsRoute } from '@/app/api/feeds/default/route';
import { GET as searchFeedsRoute } from '@/app/api/feeds/search/route';
import { POST as keywordExtractRoute } from '@/app/api/keywords/extract/route';
import { GET as stateGetRoute, POST as statePostRoute } from '@/app/api/state/route';
import {
  applySlidingSessionIfNeeded,
  clearLoginFailures,
  createLoginSession,
  getAuthenticatedSessionFromCookie,
  getClientRateLimitKey,
  hashSessionToken,
  isLoginRateLimited,
  recordLoginFailure,
  resetAuthRateLimitsForTests,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  SESSION_MAX_AGE_SECONDS,
  SLIDING_SESSION_REFRESH_MS,
} from './auth';
import {
  buildGoogleAuthorizationUrl,
  computeNonceChallenge,
  createSignedOAuthStateCookie,
  generatePkcePair,
  GOOGLE_OAUTH_COOKIE_NAME,
  GOOGLE_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  resolveOrCreateGoogleUser,
  verifySignedOAuthStateCookie,
} from './google-oauth';
import { hashPassword, verifyPassword } from './password';
import { getServerRepository, resetServerRepositoryForTests } from './sqlite-repository';

const ORIGINAL_DB_PATH = process.env.ZNEWS_DB_PATH;
const ORIGINAL_AUTH_SECRET = process.env.AUTH_SECRET;
const ORIGINAL_GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const ORIGINAL_GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;

let tempDir: string | null = null;

beforeEach(() => {
  resetAuthRateLimitsForTests();
  resetServerRepositoryForTests();
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-auth-test-'));
  process.env.ZNEWS_DB_PATH = path.join(tempDir, 'test.db');
  process.env.AUTH_SECRET = 'test-auth-secret-for-oauth-state-signing';
});

afterEach(() => {
  resetAuthRateLimitsForTests();
  resetServerRepositoryForTests();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  if (ORIGINAL_DB_PATH === undefined) delete process.env.ZNEWS_DB_PATH;
  else process.env.ZNEWS_DB_PATH = ORIGINAL_DB_PATH;
  if (ORIGINAL_AUTH_SECRET === undefined) delete process.env.AUTH_SECRET;
  else process.env.AUTH_SECRET = ORIGINAL_AUTH_SECRET;
  if (ORIGINAL_GOOGLE_CLIENT_ID === undefined) delete process.env.GOOGLE_CLIENT_ID;
  else process.env.GOOGLE_CLIENT_ID = ORIGINAL_GOOGLE_CLIENT_ID;
  if (ORIGINAL_GOOGLE_CLIENT_SECRET === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
  else process.env.GOOGLE_CLIENT_SECRET = ORIGINAL_GOOGLE_CLIENT_SECRET;
});

describe('password hashing and 7-day sliding DB sessions', () => {
  it('hashes passwords with scrypt and verifies in constant time', async () => {
    const hash = await hashPassword('my-strong-pass-1');
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(await verifyPassword('my-strong-pass-1', hash)).toBe(true);
    expect(await verifyPassword('wrong-pass', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
    expect(await verifyPassword('my-strong-pass-1', null)).toBe(false);
  });

  it('enforces 7-day sliding expiration and logs out automatically after 7 days of inactivity', () => {
    const repo = getServerRepository();
    const user = repo.createUser({
      username: 'madgf',
      email: 'zebra0303@gmail.com',
      passwordHash: null,
      role: 'admin',
    });

    const t0 = 1_800_000_000_000;
    const loginRes = NextResponse.json({ ok: true });
    createLoginSession(
      user.id,
      loginRes,
      new NextRequest('http://localhost/api/auth/login'),
      repo,
      t0
    );
    const token = loginRes.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(token).toBeTruthy();
    expect(loginRes.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);
    expect(SESSION_MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60);

    // Early activity (<10 min): no redundant refresh
    const authEarly = getAuthenticatedSessionFromCookie(token, repo, t0 + 60_000)!;
    const resEarly = applySlidingSessionIfNeeded(
      new NextRequest('http://localhost/api/state'),
      NextResponse.json({ ok: true }),
      authEarly,
      repo,
      t0 + 60_000
    );
    expect(resEarly.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    // Activity on day 6: extends session another +7 days from day 6 (to day 13)
    const day6 = t0 + 6 * 24 * 60 * 60 * 1000 + SLIDING_SESSION_REFRESH_MS;
    const authDay6 = getAuthenticatedSessionFromCookie(token, repo, day6)!;
    expect(authDay6).not.toBeNull();
    const resDay6 = applySlidingSessionIfNeeded(
      new NextRequest('http://localhost/api/state'),
      NextResponse.json({ ok: true }),
      authDay6,
      repo,
      day6
    );
    expect(resDay6.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);

    // Day 10 would have expired under fixed 7d, but MUST remain valid due to sliding refresh
    const day10 = t0 + 10 * 24 * 60 * 60 * 1000;
    expect(getAuthenticatedSessionFromCookie(token, repo, day10)).not.toBeNull();

    // After 7 full days of inactivity since day 6 -> automatically expired!
    expect(
      getAuthenticatedSessionFromCookie(token, repo, day6 + SESSION_MAX_AGE_MS + 1)
    ).toBeNull();
  });

  it('guards client IP extraction with TRUST_PROXY and locks out on 10th login failure', () => {
    const spoofedReq = new NextRequest('http://localhost/api/auth/login', {
      headers: {
        'x-forwarded-for': '203.0.113.9, 198.51.100.42',
        'x-real-ip': '198.51.100.99',
      },
    });
    expect(getClientRateLimitKey(spoofedReq, {})).toBe('local');
    expect(getClientRateLimitKey(spoofedReq, { TRUST_PROXY: 'true' })).toBe('198.51.100.99');

    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 9; i += 1) {
      recordLoginFailure('198.51.100.7', t0 + i * 1000);
      expect(isLoginRateLimited('198.51.100.7', t0 + i * 1000)).toBe(false);
    }
    recordLoginFailure('198.51.100.7', t0 + 10_000);
    expect(isLoginRateLimited('198.51.100.7', t0 + 11_000)).toBe(true);
    clearLoginFailures('198.51.100.7');
    expect(isLoginRateLimited('198.51.100.7', t0 + 11_000)).toBe(false);
  });
});

describe('multi-user auth routes & API protection', () => {
  it('blocks unauthenticated access to all news, state, enrich, reader, and keyword endpoints', async () => {
    expect((await stateGetRoute(new NextRequest('http://localhost/api/state'))).status).toBe(401);
    expect(
      (
        await statePostRoute(
          new NextRequest('http://localhost/api/state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'clearDismissedArticleIds' }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (await defaultFeedsRoute(new NextRequest('http://localhost/api/feeds/default'))).status
    ).toBe(401);
    expect(
      (await searchFeedsRoute(new NextRequest('http://localhost/api/feeds/search?q=ai&lang=en')))
        .status
    ).toBe(401);
    expect(
      (
        await enrichRoute(
          new NextRequest('http://localhost/api/articles/enrich', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ articles: [] }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await readerRoute(
          new NextRequest('http://localhost/api/articles/reader', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ articles: [] }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await keywordExtractRoute(
          new NextRequest('http://localhost/api/keywords/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: 'AI Chip' }),
          })
        )
      ).status
    ).toBe(401);
  });

  it('supports signup, duplicate checks, login by username/email, state isolation, password change, and logout', async () => {
    const signupA = await signupRoute(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'alice',
          email: 'alice@example.com',
          password: 'password-1234',
        }),
      })
    );
    expect(signupA.status).toBe(201);
    const cookieA = signupA.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(cookieA).toBeTruthy();

    // Duplicate username rejected with 409
    const dupUser = await signupRoute(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'ALICE',
          email: 'other@example.com',
          password: 'password-1234',
        }),
      })
    );
    expect(dupUser.status).toBe(409);

    // Signup user B
    const signupB = await signupRoute(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'bob',
          email: 'bob@example.com',
          password: 'password-5678',
        }),
      })
    );
    expect(signupB.status).toBe(201);
    const cookieB = signupB.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(cookieB).toBeTruthy();

    // User A writes a keyword rule; User B must NOT see it
    const postA = await statePostRoute(
      new NextRequest('http://localhost/api/state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${cookieA}`,
        },
        body: JSON.stringify({
          action: 'upsertKeywordRule',
          rule: { keyword: 'quantum', displayLabel: 'Quantum', status: 'pinned', updatedAt: 100 },
        }),
      })
    );
    expect(postA.status).toBe(200);

    const stateB = await stateGetRoute(
      new NextRequest('http://localhost/api/state', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieB}` },
      })
    );
    expect((await stateB.json()).rules).toHaveLength(0);

    // Login User A via email on a second session
    const loginA2 = await loginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'ALICE@example.com', password: 'password-1234' }),
      })
    );
    expect(loginA2.status).toBe(200);
    const cookieA2 = loginA2.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(cookieA2).toBeTruthy();

    // Password change on session A2 revokes session A1 while keeping A2 alive
    const pwRes = await passwordRoute(
      new NextRequest('http://localhost/api/auth/password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: `${SESSION_COOKIE_NAME}=${cookieA2}`,
        },
        body: JSON.stringify({
          currentPassword: 'password-1234',
          newPassword: 'new-strong-password-99',
        }),
      })
    );
    expect(pwRes.status).toBe(200);

    const sessionA1 = await sessionRoute(
      new NextRequest('http://localhost/api/auth/session', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieA}` },
      })
    );
    expect((await sessionA1.json()).authenticated).toBe(false);

    const sessionA2 = await sessionRoute(
      new NextRequest('http://localhost/api/auth/session', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieA2}` },
      })
    );
    expect((await sessionA2.json()).authenticated).toBe(true);

    // Logout revokes session A2
    const logoutRes = await logoutRoute(
      new NextRequest('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieA2}` },
      })
    );
    expect(logoutRes.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(0);
    const afterLogout = await sessionRoute(
      new NextRequest('http://localhost/api/auth/session', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieA2}` },
      })
    );
    expect((await afterLogout.json()).authenticated).toBe(false);
  });
});

describe('Google OAuth 2.0 PKCE helpers', () => {
  it('signs/verifies PKCE state cookies and rejects mismatched or expired state', () => {
    const pkce = generatePkcePair();
    const authUrl = buildGoogleAuthorizationUrl({
      clientId: 'client-id-123',
      redirectUri: 'https://znews.zlog.pe.kr/api/auth/google/callback',
      state: 'state-xyz',
      codeChallenge: pkce.codeChallenge,
    });
    expect(authUrl).toContain('code_challenge_method=S256');
    expect(authUrl).toContain('scope=openid+email+profile');

    const t0 = 1_800_000_000_000;
    const cookie = createSignedOAuthStateCookie(
      { state: 'state-xyz', codeVerifier: pkce.codeVerifier, returnTo: '/admin' },
      t0
    );
    const verified = verifySignedOAuthStateCookie(cookie, 'state-xyz', t0 + 1000);
    expect(verified?.returnTo).toBe('/admin');
    expect(verified?.codeVerifier).toBe(pkce.codeVerifier);

    expect(verifySignedOAuthStateCookie(cookie, 'wrong-state', t0 + 1000)).toBeNull();
    expect(verifySignedOAuthStateCookie(cookie, 'state-xyz', t0 + 11 * 60 * 1000)).toBeNull();
  });

  it('auto-links verified email to existing madgf account and auto-creates new Google users', () => {
    const repo = getServerRepository();
    const madgf = repo.createUser({
      username: 'madgf',
      email: 'zebra0303@gmail.com',
      passwordHash: null,
      role: 'admin',
      mustChangePassword: true,
    });

    const linked = resolveOrCreateGoogleUser(repo, {
      sub: 'google-sub-madgf',
      email: 'zebra0303@gmail.com',
      emailVerified: true,
    });
    expect(linked.id).toBe(madgf.id);
    expect(repo.toAuthUser(linked).hasGoogleLinked).toBe(true);

    // Repeat sign-in resolves by (google, sub)
    const repeat = resolveOrCreateGoogleUser(repo, {
      sub: 'google-sub-madgf',
      email: 'zebra0303@gmail.com',
      emailVerified: true,
    });
    expect(repeat.id).toBe(madgf.id);

    // Brand-new Google user gets an auto-generated username
    const newcomer = resolveOrCreateGoogleUser(repo, {
      sub: 'google-sub-new',
      email: 'New.Reader@gmail.com',
      emailVerified: true,
    });
    expect(newcomer.id).not.toBe(madgf.id);
    expect(newcomer.username).toBe('new_reader');
    expect(newcomer.email).toBe('new.reader@gmail.com');
  });

  it('completes Android Google OAuth start -> callback -> one-time exchange flow with nonce binding', async () => {
    process.env.GOOGLE_CLIENT_ID = 'android-test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'android-test-client-secret';

    const nonceVerifier = 'a'.repeat(43);
    const nonceChallenge = computeNonceChallenge(nonceVerifier);

    // Reject missing/invalid nonce_challenge for Android client
    const badStart = await googleStartRoute(
      new NextRequest('http://localhost/api/auth/google/start?client=android&nonce_challenge=short')
    );
    expect(badStart.headers.get('location')).toBe(
      'znews://auth/callback?error=google_state_invalid'
    );

    // Valid start returns 302 to Google and stores client='android' in signed cookie
    const startRes = await googleStartRoute(
      new NextRequest(
        `http://localhost/api/auth/google/start?client=android&nonce_challenge=${nonceChallenge}&next=%2Fadmin`
      )
    );
    expect(startRes.status).toBe(302);
    expect(startRes.headers.get('cache-control')).toBe('no-store');
    const authUrl = new URL(startRes.headers.get('location') ?? '');
    const oauthState = authUrl.searchParams.get('state') ?? '';
    const oauthCookie = startRes.cookies.get(GOOGLE_OAUTH_COOKIE_NAME)?.value ?? '';
    expect(oauthState).toBeTruthy();
    expect(oauthCookie).toBeTruthy();

    // Cancelled callback returns HTML handoff bridge targeting znews://auth/callback?error=google_cancelled
    const cancelRes = await googleCallbackRoute(
      new NextRequest('http://localhost/api/auth/google/callback?error=access_denied', {
        headers: { cookie: `${GOOGLE_OAUTH_COOKIE_NAME}=${oauthCookie}` },
      })
    );
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.headers.get('content-type')).toContain('text/html');
    const cancelHtml = await cancelRes.text();
    expect(cancelHtml).toContain('znews://auth/callback?error=google_cancelled');
    expect(cancelHtml).toContain(
      'intent://auth/callback?error=google_cancelled#Intent;scheme=znews;package=kr.pe.zlog.znews;end'
    );

    // Mock Google token & userinfo responses for successful callback
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === GOOGLE_TOKEN_ENDPOINT) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token' }), { status: 200 });
      }
      if (url === GOOGLE_USERINFO_ENDPOINT) {
        return new Response(
          JSON.stringify({
            sub: 'google-android-sub-1',
            email: 'android.user@gmail.com',
            email_verified: true,
          }),
          { status: 200 }
        );
      }
      return new Response('unexpected', { status: 500 });
    });

    try {
      const cbRes = await googleCallbackRoute(
        new NextRequest(
          `http://localhost/api/auth/google/callback?code=google-code-123&state=${encodeURIComponent(oauthState)}`,
          { headers: { cookie: `${GOOGLE_OAUTH_COOKIE_NAME}=${oauthCookie}` } }
        )
      );
      expect(cbRes.status).toBe(200);
      expect(cbRes.headers.get('content-type')).toContain('text/html');
      expect(cbRes.headers.get('cache-control')).toBe('no-store');
      expect(cbRes.headers.get('referrer-policy')).toBe('no-referrer');
      // Must NOT set session cookie inside Custom Tabs
      expect(cbRes.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
      const cbHtml = await cbRes.text();
      const deepLinkMatch = cbHtml.match(/znews:\/\/auth\/callback\?code=([A-Za-z0-9_-]+)/);
      expect(deepLinkMatch).not.toBeNull();
      const transferCode = deepLinkMatch?.[1] ?? '';
      expect(transferCode.length).toBeGreaterThanOrEqual(16);
      expect(cbHtml).toContain(
        `intent://auth/callback?code=${transferCode}#Intent;scheme=znews;package=kr.pe.zlog.znews;end`
      );

      // Nonce mismatch is rejected (and consumes the code)
      const mismatchRepo = getServerRepository();
      const user = mismatchRepo.getUserByEmail('android.user@gmail.com')!;
      mismatchRepo.createAuthTransferCode({
        codeHash: hashSessionToken('valid-mismatch-code-123456'),
        userId: user.id,
        nonceChallenge,
        returnTo: '/admin',
      });
      const mismatchRes = await mobileExchangeRoute(
        new NextRequest(
          `http://localhost/api/auth/mobile/exchange?code=valid-mismatch-code-123456&nonce=${'b'.repeat(43)}`
        )
      );
      expect(mismatchRes.headers.get('location')).toContain('/login?error=google_state_invalid');
      expect(mismatchRes.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

      // Valid POST exchange (preferred Android WebView postUrl) sets 7-day znews_session cookie and returns 303 See Other
      const okPostExchange = await mobileExchangePostRoute(
        new NextRequest('http://localhost/api/auth/mobile/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code: transferCode, nonce: nonceVerifier }).toString(),
        })
      );
      expect(okPostExchange.status).toBe(303);
      expect(okPostExchange.headers.get('location')).toBe('http://localhost/admin');
      expect(okPostExchange.headers.get('referrer-policy')).toBe('no-referrer');
      const postSessionCookie = okPostExchange.cookies.get(SESSION_COOKIE_NAME);
      expect(postSessionCookie?.httpOnly).toBe(true);
      expect(postSessionCookie?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);

      // Replay while already signed in redirects cleanly to /
      const postReplaySignedIn = await mobileExchangePostRoute(
        new NextRequest('http://localhost/api/auth/mobile/exchange', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            cookie: `${SESSION_COOKIE_NAME}=${postSessionCookie?.value}`,
          },
          body: new URLSearchParams({ code: transferCode, nonce: nonceVerifier }).toString(),
        })
      );
      expect(postReplaySignedIn.status).toBe(303);
      expect(postReplaySignedIn.headers.get('location')).toBe('http://localhost/');

      // Valid GET exchange (backward compatibility) returns 302 and sets 7-day znews_session cookie
      const getTransferCode = 'get-exchange-transfer-code-123456';
      mismatchRepo.createAuthTransferCode({
        codeHash: hashSessionToken(getTransferCode),
        userId: user.id,
        nonceChallenge,
        returnTo: '/admin',
      });
      const okExchange = await mobileExchangeRoute(
        new NextRequest(
          `http://localhost/api/auth/mobile/exchange?code=${encodeURIComponent(getTransferCode)}&nonce=${nonceVerifier}`
        )
      );
      expect(okExchange.status).toBe(302);
      expect(okExchange.headers.get('location')).toBe('http://localhost/admin');
      expect(okExchange.headers.get('referrer-policy')).toBe('no-referrer');
      const sessionCookie = okExchange.cookies.get(SESSION_COOKIE_NAME);
      expect(sessionCookie?.httpOnly).toBe(true);
      expect(sessionCookie?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);

      // Replay while already signed in redirects cleanly to /
      const backReplay = await mobileExchangeRoute(
        new NextRequest(
          `http://localhost/api/auth/mobile/exchange?code=${encodeURIComponent(getTransferCode)}&nonce=${nonceVerifier}`,
          { headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionCookie?.value}` } }
        )
      );
      expect(backReplay.status).toBe(302);
      expect(backReplay.headers.get('location')).toBe('http://localhost/');

      // Replay without session redirects to error
      const unauthReplay = await mobileExchangeRoute(
        new NextRequest(
          `http://localhost/api/auth/mobile/exchange?code=${encodeURIComponent(getTransferCode)}&nonce=${nonceVerifier}`
        )
      );
      expect(unauthReplay.status).toBe(302);
      expect(unauthReplay.headers.get('location')).toContain('/login?error=google_state_invalid');

      // Automatic onResume fallback (mode=resume with app-held nonce verifier only) consumes
      // pending transfer code and logs in when the user closes the Custom Tab without deep link.
      const resumeNonceVerifier = 'r'.repeat(43);
      const resumeNonceChallenge = computeNonceChallenge(resumeNonceVerifier);
      mismatchRepo.createAuthTransferCode({
        codeHash: hashSessionToken('resume-fallback-code-123456'),
        userId: user.id,
        nonceChallenge: resumeNonceChallenge,
        returnTo: '/admin',
      });
      const resumeOk = await mobileExchangePostRoute(
        new NextRequest('http://localhost/api/auth/mobile/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ nonce: resumeNonceVerifier, mode: 'resume' }).toString(),
        })
      );
      expect(resumeOk.status).toBe(303);
      expect(resumeOk.headers.get('location')).toBe('http://localhost/admin');
      expect(resumeOk.cookies.get(SESSION_COOKIE_NAME)?.httpOnly).toBe(true);

      // Replaying mode=resume after consumption (or when user cancelled Custom Tab) redirects
      // cleanly to /login without setting a session or flashing a state error.
      const resumeCancelled = await mobileExchangePostRoute(
        new NextRequest('http://localhost/api/auth/mobile/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ nonce: resumeNonceVerifier, mode: 'resume' }).toString(),
        })
      );
      expect(resumeCancelled.status).toBe(303);
      expect(resumeCancelled.headers.get('location')).toBe('http://localhost/login');
      expect(resumeCancelled.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
