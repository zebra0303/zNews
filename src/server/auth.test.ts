import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  attachSlidingSessionCookieIfNeeded,
  clearLoginFailures,
  createSessionToken,
  getClientRateLimitKey,
  isLoginRateLimited,
  parseVerifiedSessionToken,
  recordLoginFailure,
  resetLoginRateLimitsForTests,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  SLIDING_SESSION_REFRESH_MS,
  verifyAdminPassword,
  verifySessionToken,
} from './auth';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as sessionRoute } from '@/app/api/auth/session/route';
import { POST as keywordExtractRoute } from '@/app/api/keywords/extract/route';
import { POST as statePostRoute } from '@/app/api/state/route';

const ORIGINAL_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ORIGINAL_AUTH_SECRET = process.env.AUTH_SECRET;

afterEach(() => {
  resetLoginRateLimitsForTests();
  if (ORIGINAL_ADMIN_PASSWORD === undefined) {
    delete process.env.ADMIN_PASSWORD;
  } else {
    process.env.ADMIN_PASSWORD = ORIGINAL_ADMIN_PASSWORD;
  }
  if (ORIGINAL_AUTH_SECRET === undefined) {
    delete process.env.AUTH_SECRET;
  } else {
    process.env.AUTH_SECRET = ORIGINAL_AUTH_SECRET;
  }
});

describe('server auth helpers', () => {
  it('verifies passwords in constant time and validates/expires HMAC session tokens', () => {
    const env = { ADMIN_PASSWORD: 'super-secret-pass' };
    expect(verifyAdminPassword('super-secret-pass', env)).toBe(true);
    expect(verifyAdminPassword('wrong-pass', env)).toBe(false);
    expect(verifyAdminPassword('', env)).toBe(false);

    const t0 = 1_800_000_000_000;
    const token = createSessionToken(t0, env);
    expect(verifySessionToken(token, t0 + 1000, env)).toBe(true);
    expect(verifySessionToken(`${token.slice(0, -1)}0`, t0 + 1000, env)).toBe(false);

    // Expired after 30 days
    expect(verifySessionToken(token, t0 + SESSION_MAX_AGE_SECONDS * 1000 + 1, env)).toBe(false);

    // Changing ADMIN_PASSWORD invalidates existing tokens
    expect(verifySessionToken(token, t0 + 1000, { ADMIN_PASSWORD: 'rotated-pass' })).toBe(false);
  });

  it('extends session cookie expiry by +30 days on activity after refresh threshold (sliding session)', () => {
    const env = { ADMIN_PASSWORD: 'slide-secret' };
    const t0 = 1_800_000_000_000;
    const token = createSessionToken(t0, env);

    // Activity 10 seconds later (< 1 min threshold): no redundant Set-Cookie
    const reqEarly = new NextRequest('http://localhost/api/feeds/default', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    const resEarly = attachSlidingSessionCookieIfNeeded(
      reqEarly,
      NextResponse.json({ ok: true }),
      t0 + 10_000,
      env
    );
    expect(resEarly.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();

    // Activity 5 days later: re-issues cookie extending expiry by +30 days from tLater
    const tLater = t0 + 5 * 24 * 60 * 60 * 1000 + SLIDING_SESSION_REFRESH_MS;
    const reqLater = new NextRequest('http://localhost/api/feeds/default', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    const resLater = attachSlidingSessionCookieIfNeeded(
      reqLater,
      NextResponse.json({ ok: true }),
      tLater,
      env
    );
    const refreshed = resLater.cookies.get(SESSION_COOKIE_NAME);
    expect(refreshed?.value).toBeTruthy();
    expect(refreshed?.httpOnly).toBe(true);
    expect(refreshed?.maxAge).toBe(SESSION_MAX_AGE_SECONDS);

    const parsed = parseVerifiedSessionToken(refreshed?.value, tLater + 1000, env);
    expect(parsed?.issuedAt).toBe(tLater);
    expect(parsed?.expiresAt).toBe(tLater + SESSION_MAX_AGE_SECONDS * 1000);
  });

  it('extracts client IP safely with TRUST_PROXY guard and locks out on 10th login failure via @zebra/core limiter', () => {
    const spoofedReq = new NextRequest('http://localhost/api/auth/login', {
      headers: {
        'x-forwarded-for': '203.0.113.9, 198.51.100.42',
        'x-real-ip': '198.51.100.99',
      },
    });
    // Without TRUST_PROXY=true, forwarded headers are ignored to prevent spoofing
    expect(getClientRateLimitKey(spoofedReq, {})).toBe('local');
    // With TRUST_PROXY=true, @zebra/core extractClientIp honors x-real-ip / rightmost hop
    expect(getClientRateLimitKey(spoofedReq, { TRUST_PROXY: 'true' })).toBe('198.51.100.99');

    const xffOnlyReq = new NextRequest('http://localhost/api/auth/login', {
      headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.7' },
    });
    expect(getClientRateLimitKey(xffOnlyReq, { TRUST_PROXY: 'true' })).toBe('198.51.100.7');

    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 9; i += 1) {
      recordLoginFailure('198.51.100.7', t0 + i * 1000);
      expect(isLoginRateLimited('198.51.100.7', t0 + i * 1000)).toBe(false);
    }
    // 10th failure triggers lockout within the 15-minute window
    recordLoginFailure('198.51.100.7', t0 + 10_000);
    expect(isLoginRateLimited('198.51.100.7', t0 + 11_000)).toBe(true);
    // Lockout clears after window expiration
    expect(isLoginRateLimited('198.51.100.7', t0 + 15 * 60 * 1000 + 1)).toBe(false);

    // Explicit reset on valid login clears failure state immediately
    for (let i = 0; i < 10; i += 1) {
      recordLoginFailure('client-b', t0);
    }
    expect(isLoginRateLimited('client-b', t0)).toBe(true);
    clearLoginFailures('client-b');
    expect(isLoginRateLimited('client-b', t0)).toBe(false);
  });
});

describe('auth & state route protection', () => {
  it('blocks unauthenticated POST /api/state with 401 and allows after POST /api/auth/login', async () => {
    process.env.ADMIN_PASSWORD = 'test-admin-password';

    const unauthStateRes = await statePostRoute(
      new NextRequest('http://localhost/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clearDismissedArticleIds' }),
      })
    );
    expect(unauthStateRes.status).toBe(401);

    const badLogin = await loginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'nope' }),
      })
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await loginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-admin-password' }),
      })
    );
    expect(goodLogin.status).toBe(200);
    const sessionCookie = goodLogin.cookies.get(SESSION_COOKIE_NAME)?.value;
    expect(sessionCookie).toBeTruthy();

    const sessionRes = await sessionRoute(
      new NextRequest('http://localhost/api/auth/session', {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}` },
      })
    );
    expect(await sessionRes.json()).toEqual({ authEnabled: true, authenticated: true });

    const logoutRes = await logoutRoute(
      new NextRequest('http://localhost/api/auth/logout', { method: 'POST' })
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(0);

    const unauthExtractRes = await keywordExtractRoute(
      new NextRequest('http://localhost/api/keywords/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'AI Chip Breakthrough' }),
      })
    );
    expect(unauthExtractRes.status).toBe(401);
  });
});
