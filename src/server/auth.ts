import crypto from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';

export const SESSION_COOKIE_NAME = 'znews_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;
export const SLIDING_SESSION_REFRESH_MS = 60 * 1000; // Re-issue cookie at most once per minute of activity

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_FAILURES = 10;
const MAX_RATE_LIMIT_KEYS = 1_000;

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

const loginFailuresByKey = new Map<string, RateLimitEntry>();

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

export function getClientRateLimitKey(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip')?.trim();
  return forwarded || realIp || 'local';
}

export function isLoginRateLimited(key: string, nowMs: number = Date.now()): boolean {
  const entry = loginFailuresByKey.get(key);
  if (!entry) return false;
  if (nowMs - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    loginFailuresByKey.delete(key);
    return false;
  }
  return entry.count >= RATE_LIMIT_MAX_FAILURES;
}

export function recordLoginFailure(key: string, nowMs: number = Date.now()): void {
  const entry = loginFailuresByKey.get(key);
  if (!entry || nowMs - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    if (loginFailuresByKey.size >= MAX_RATE_LIMIT_KEYS) {
      for (const [k, v] of loginFailuresByKey.entries()) {
        if (nowMs - v.windowStart >= RATE_LIMIT_WINDOW_MS) {
          loginFailuresByKey.delete(k);
        }
      }
      if (loginFailuresByKey.size >= MAX_RATE_LIMIT_KEYS) {
        const oldestKey = loginFailuresByKey.keys().next().value;
        if (oldestKey !== undefined) {
          loginFailuresByKey.delete(oldestKey);
        }
      }
    }
    loginFailuresByKey.set(key, { count: 1, windowStart: nowMs });
    return;
  }
  entry.count += 1;
}

export function clearLoginFailures(key: string): void {
  loginFailuresByKey.delete(key);
}

export function resetLoginRateLimitsForTests(): void {
  loginFailuresByKey.clear();
}
