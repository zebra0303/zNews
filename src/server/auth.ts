import crypto from 'node:crypto';
import { createMemoryRateLimiter, extractClientIp } from '@zebra/core/server';
import type { NextRequest, NextResponse } from 'next/server';

export const SESSION_COOKIE_NAME = 'znews_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;
export const SLIDING_SESSION_REFRESH_MS = 60 * 1000; // Re-issue cookie at most once per minute of activity

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_FAILURES = 10;
const MAX_RATE_LIMIT_KEYS = 1_000;

// Use @zebra/core/server bounded rate limiter (allows max-1 failures before locking out on the Nth failure)
const loginFailureLimiter = createMemoryRateLimiter({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: RATE_LIMIT_MAX_FAILURES - 1,
  maxEntries: MAX_RATE_LIMIT_KEYS,
});
const loginBlockedUntil = new Map<string, number>();

export type AuthEnv = Record<string, string | undefined>;

export interface AuthStatus {
  authEnabled: boolean;
  authenticated: boolean;
}

export function getConfiguredAdminPassword(env: AuthEnv = process.env): string {
  return (env.ADMIN_PASSWORD ?? '').trim();
}

export function isAuthEnabled(env: AuthEnv = process.env): boolean {
  return getConfiguredAdminPassword(env).length > 0;
}

function getSigningKey(env: AuthEnv = process.env): Buffer {
  const explicitSecret = (env.AUTH_SECRET ?? '').trim();
  const material = explicitSecret || `znews-session-key:${getConfiguredAdminPassword(env)}`;
  return crypto.createHash('sha256').update(material, 'utf8').digest();
}

/**
 * Constant-time password verification against configured ADMIN_PASSWORD.
 */
export function verifyAdminPassword(candidate: string, env: AuthEnv = process.env): boolean {
  const configured = getConfiguredAdminPassword(env);
  if (!configured || !candidate) return false;

  const candidateHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const configuredHash = crypto.createHash('sha256').update(configured, 'utf8').digest();
  return crypto.timingSafeEqual(candidateHash, configuredHash);
}

/**
 * Creates a signed session token: `<issuedAtMs>.<expiresAtMs>.<hmacHex>`.
 */
export function createSessionToken(nowMs: number = Date.now(), env: AuthEnv = process.env): string {
  const issuedAt = Math.floor(nowMs);
  const expiresAt = issuedAt + SESSION_MAX_AGE_MS;
  const payload = `${issuedAt}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', getSigningKey(env)).update(payload, 'utf8').digest('hex');
  return `${payload}.${sig}`;
}

export interface VerifiedSession {
  issuedAt: number;
  expiresAt: number;
}

/**
 * Verifies a signed session token and returns its timestamps when valid, or null otherwise.
 */
export function parseVerifiedSessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): VerifiedSession | null {
  if (!isAuthEnabled(env)) return null;
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [issuedRaw, expiresRaw, sigHex] = parts;

  if (!/^\d+$/.test(issuedRaw) || !/^\d+$/.test(expiresRaw) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return null;
  }

  const issuedAt = Number(issuedRaw);
  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || nowMs >= expiresAt) {
    return null;
  }

  const payload = `${issuedRaw}.${expiresRaw}`;
  const expectedHex = crypto
    .createHmac('sha256', getSigningKey(env))
    .update(payload, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(sigHex.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  return { issuedAt, expiresAt };
}

/**
 * Verifies a signed session token's HMAC signature and expiry timestamp.
 */
export function verifySessionToken(
  token: string | undefined | null,
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): boolean {
  if (!isAuthEnabled(env)) return true;
  return parseVerifiedSessionToken(token, nowMs, env) !== null;
}

/**
 * Extends a valid session cookie by another 30 days (sliding expiration) when activity occurs
 * after SLIDING_SESSION_REFRESH_MS has elapsed since the token was issued.
 */
export function attachSlidingSessionCookieIfNeeded<T extends NextResponse>(
  request: NextRequest | Request,
  response: T,
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): T {
  if (!isAuthEnabled(env)) return response;

  let rawToken: string | undefined;
  if ('cookies' in request && typeof request.cookies?.get === 'function') {
    rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  } else {
    const cookieHeader = request.headers.get('cookie') ?? '';
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === SESSION_COOKIE_NAME) {
        rawToken = part.slice(idx + 1).trim();
        break;
      }
    }
  }

  const verified = parseVerifiedSessionToken(rawToken, nowMs, env);
  if (!verified) return response;

  if (nowMs - verified.issuedAt < SLIDING_SESSION_REFRESH_MS) {
    return response;
  }

  const secure =
    'nextUrl' in request
      ? isSecureRequest(request as NextRequest)
      : request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https' ||
        request.url.startsWith('https://');

  response.cookies.set(SESSION_COOKIE_NAME, createSessionToken(nowMs, env), {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}

export function getAuthStatusFromCookieValue(
  cookieValue: string | undefined | null,
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): AuthStatus {
  const authEnabled = isAuthEnabled(env);
  if (!authEnabled) {
    return { authEnabled: false, authenticated: true };
  }
  return {
    authEnabled: true,
    authenticated: verifySessionToken(cookieValue, nowMs, env),
  };
}

export function getAuthStatusFromRequest(
  request: NextRequest,
  env: AuthEnv = process.env
): AuthStatus {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  return getAuthStatusFromCookieValue(token, Date.now(), env);
}

export function isSecureRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedProto) {
    return forwardedProto.toLowerCase() === 'https';
  }
  return request.nextUrl.protocol === 'https:';
}

/**
 * Extract client rate-limit key using @zebra/core/server extractClientIp.
 * Proxy headers are only trusted when TRUST_PROXY=true to prevent X-Forwarded-For spoofing.
 */
export function getClientRateLimitKey(request: NextRequest, env: AuthEnv = process.env): string {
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

export function resetLoginRateLimitsForTests(): void {
  loginFailureLimiter.reset();
  loginBlockedUntil.clear();
}
