import crypto from 'node:crypto';
import { createMemoryRateLimiter, extractClientIp } from '@zebra/core/server';
import { NextResponse, type NextRequest } from 'next/server';
import type { AuthUser } from '@/domain/auth';
import {
  getServerRepository,
  type SessionRecord,
  type SqliteNewsRepository,
  type UserRecord,
} from '@/server/sqlite-repository';

export const SESSION_COOKIE_NAME = 'znews_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;
export const SLIDING_SESSION_REFRESH_MS = 10 * 60 * 1000; // Refresh at most once per 10 min of activity

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_RATE_LIMIT_MAX_FAILURES = 10;
const SIGNUP_RATE_LIMIT_MAX_ATTEMPTS = 10;
const MAX_RATE_LIMIT_KEYS = 1_000;

// Use @zebra/core/server bounded rate limiter (allows max-1 failures before locking out on the Nth failure)
const loginFailureLimiter = createMemoryRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: LOGIN_RATE_LIMIT_MAX_FAILURES - 1,
  maxEntries: MAX_RATE_LIMIT_KEYS,
});
const loginBlockedUntil = new Map<string, number>();

const signupLimiter = createMemoryRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: SIGNUP_RATE_LIMIT_MAX_ATTEMPTS,
  maxEntries: MAX_RATE_LIMIT_KEYS,
});

export type AuthEnv = Record<string, string | undefined>;

export interface AuthenticatedSession {
  session: SessionRecord;
  user: AuthUser;
  userRecord: UserRecord;
  rawToken: string;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function extractSessionCookieFromRequest(
  request: NextRequest | Request
): string | undefined {
  if ('cookies' in request && typeof request.cookies?.get === 'function') {
    const val = request.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
    return val || undefined;
  }
  const cookieHeader = request.headers.get('cookie') ?? '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
      const raw = part.slice(idx + 1).trim();
      if (!raw) return undefined;
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return undefined;
}

export function isSecureRequest(request: NextRequest | Request): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedProto) {
    return forwardedProto.toLowerCase() === 'https';
  }
  if ('nextUrl' in request && request.nextUrl?.protocol) {
    return request.nextUrl.protocol === 'https:';
  }
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function resolveAppOrigin(request: NextRequest, env: AuthEnv = process.env): string {
  const explicit = env.APP_BASE_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, '');
  }
  if (env.TRUST_PROXY === 'true') {
    const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const host =
      request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
      request.headers.get('host')?.trim();
    if (proto && host) {
      return `${proto}://${host}`;
    }
  }
  return request.nextUrl.origin;
}

export function setSessionCookie(response: NextResponse, token: string, secure: boolean): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse, secure: boolean): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: 0,
  });
}

/**
 * Resolves an opaque session token cookie against SQLite.
 * Returns null if missing, unknown, or expired (7-day idle timeout).
 */
export function getAuthenticatedSessionFromCookie(
  cookieValue: string | undefined | null,
  repo: SqliteNewsRepository = getServerRepository(),
  nowMs: number = Date.now()
): AuthenticatedSession | null {
  const rawToken = cookieValue?.trim();
  if (!rawToken || rawToken.length < 16) return null;

  const tokenHash = hashSessionToken(rawToken);
  const found = repo.getSessionWithUser(tokenHash, nowMs);
  if (!found) return null;

  return {
    session: found.session,
    user: repo.toAuthUser(found.user),
    userRecord: found.user,
    rawToken,
  };
}

/**
 * Creates a persistent 7-day DB session and sets the HttpOnly session cookie on `response`.
 */
export function createLoginSession(
  userId: string,
  response: NextResponse,
  request: NextRequest | Request,
  repo: SqliteNewsRepository = getServerRepository(),
  nowMs: number = Date.now()
): SessionRecord {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const session = repo.createSession(userId, tokenHash, nowMs, SESSION_MAX_AGE_MS);
  setSessionCookie(response, rawToken, isSecureRequest(request));
  return session;
}

/**
 * Enforces an authenticated DB session for API Route Handlers.
 * Clears stale invalid/expired cookies automatically when present.
 */
export function requireAuthenticatedRequest(
  request: NextRequest | Request,
  repo: SqliteNewsRepository = getServerRepository(),
  nowMs: number = Date.now()
): { ok: true; auth: AuthenticatedSession } | { ok: false; response: NextResponse } {
  const rawCookie = extractSessionCookieFromRequest(request);
  const auth = getAuthenticatedSessionFromCookie(rawCookie, repo, nowMs);
  if (!auth) {
    const response = NextResponse.json(
      { error: '로그인이 필요합니다.', code: 'AUTH_REQUIRED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
    if (rawCookie) {
      clearSessionCookie(response, isSecureRequest(request));
    }
    return { ok: false, response };
  }
  return { ok: true, auth };
}

/**
 * Extends the session by +7 days in SQLite and re-issues the cookie when activity occurs
 * after SLIDING_SESSION_REFRESH_MS has elapsed since `lastActiveAt`.
 */
export function applySlidingSessionIfNeeded<T extends NextResponse>(
  request: NextRequest | Request,
  response: T,
  auth: AuthenticatedSession,
  repo: SqliteNewsRepository = getServerRepository(),
  nowMs: number = Date.now()
): T {
  if (nowMs - auth.session.lastActiveAt < SLIDING_SESSION_REFRESH_MS) {
    return response;
  }
  repo.touchSession(auth.session.id, nowMs, SESSION_MAX_AGE_MS);
  setSessionCookie(response, auth.rawToken, isSecureRequest(request));
  return response;
}

/**
 * Extract client rate-limit key using @zebra/core/server extractClientIp.
 * Proxy headers are only trusted when TRUST_PROXY=true to prevent X-Forwarded-For spoofing.
 */
export function getClientRateLimitKey(
  request: NextRequest | Request,
  env: AuthEnv = process.env
): string {
  const trustProxy = env.TRUST_PROXY === 'true';
  return extractClientIp(request.headers, 'local', trustProxy);
}

export function isLoginRateLimited(key: string, nowMs: number = Date.now()): boolean {
  const blockedUntil = loginBlockedUntil.get(key);
  if (blockedUntil === undefined) return false;
  if (nowMs >= blockedUntil) {
    loginBlockedUntil.delete(key);
    return false;
  }
  return true;
}

export function recordLoginFailure(key: string, nowMs: number = Date.now()): void {
  const result = loginFailureLimiter.check(key, nowMs);
  if (!result.allowed) {
    if (loginBlockedUntil.size >= MAX_RATE_LIMIT_KEYS) {
      for (const [k, until] of loginBlockedUntil.entries()) {
        if (nowMs >= until) loginBlockedUntil.delete(k);
      }
      if (loginBlockedUntil.size >= MAX_RATE_LIMIT_KEYS) {
        const oldestKey = loginBlockedUntil.keys().next().value;
        if (oldestKey !== undefined) loginBlockedUntil.delete(oldestKey);
      }
    }
    loginBlockedUntil.set(key, result.resetAt);
  }
}

export function clearLoginFailures(key: string): void {
  loginFailureLimiter.reset(key);
  loginBlockedUntil.delete(key);
}

export function checkSignupRateLimit(key: string, nowMs: number = Date.now()): boolean {
  return signupLimiter.check(key, nowMs).allowed;
}

export function resetAuthRateLimitsForTests(): void {
  loginFailureLimiter.reset();
  loginBlockedUntil.clear();
  signupLimiter.reset();
}
