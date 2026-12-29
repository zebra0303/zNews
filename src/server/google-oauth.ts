import crypto from 'node:crypto';
import { sanitizeReturnTo } from '@/domain/auth';
import type { AuthEnv } from '@/server/auth';
import type { SqliteNewsRepository, UserRecord } from '@/server/sqlite-repository';

export const GOOGLE_OAUTH_COOKIE_NAME = 'znews_google_oauth';
export const GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS = 60 * 10; // 10 minutes
const GOOGLE_OAUTH_COOKIE_TTL_MS = GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000;
const GOOGLE_OAUTH_TIMEOUT_MS = 7_000;

export const ANDROID_AUTH_CALLBACK_BASE = 'znews://auth/callback';
export const ANDROID_APP_PACKAGE = 'kr.pe.zlog.znews';
export const MOBILE_TRANSFER_CODE_TTL_MS = 3 * 60 * 1000; // 3 minutes

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

const NONCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{32,128}$/;

export type OAuthClientType = 'web' | 'android';

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  returnTo: string;
  client: OAuthClientType;
  nonceChallenge?: string;
  exp: number;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export function getGoogleOAuthConfig(env: AuthEnv = process.env): GoogleOAuthConfig | null {
  const clientId = (env.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isGoogleOAuthConfigured(env: AuthEnv = process.env): boolean {
  return getGoogleOAuthConfig(env) !== null;
}

function getOAuthStateSigningKey(env: AuthEnv = process.env): Buffer {
  const secret = (env.AUTH_SECRET ?? '').trim() || (env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!secret) {
    throw new Error('AUTH_SECRET or GOOGLE_CLIENT_SECRET must be configured for Google OAuth.');
  }
  return crypto.createHash('sha256').update(`znews-google-oauth:${secret}`, 'utf8').digest();
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function generateOAuthState(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function isValidNonceChallenge(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && NONCE_CHALLENGE_RE.test(raw);
}

export function computeNonceChallenge(nonceVerifier: string): string {
  return crypto.createHash('sha256').update(nonceVerifier, 'ascii').digest('base64url');
}

export function verifyNonceChallenge(nonceVerifier: string, expectedChallenge: string): boolean {
  if (!nonceVerifier || !isValidNonceChallenge(expectedChallenge)) return false;
  const computed = computeNonceChallenge(nonceVerifier);
  const a = Buffer.from(computed, 'ascii');
  const b = Buffer.from(expectedChallenge, 'ascii');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function generateMobileTransferCode(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function buildAndroidCallbackUrl(params: { code?: string; error?: string }): string {
  const url = new URL(ANDROID_AUTH_CALLBACK_BASE);
  if (params.code) {
    url.searchParams.set('code', params.code);
  }
  if (params.error) {
    url.searchParams.set('error', params.error);
  }
  return url.toString();
}

/**
 * Builds an Android `intent://` URI targeting `kr.pe.zlog.znews` for reliable user-gesture
 * handoff from Chrome Custom Tabs / Samsung Internet back into `MainActivity`.
 */
export function buildAndroidIntentCallbackUrl(params: { code?: string; error?: string }): string {
  const query = new URLSearchParams();
  if (params.code) {
    query.set('code', params.code);
  }
  if (params.error) {
    query.set('error', params.error);
  }
  const qs = query.toString();
  const pathWithQuery = qs ? `auth/callback?${qs}` : 'auth/callback';
  return `intent://${pathWithQuery}#Intent;scheme=znews;package=${ANDROID_APP_PACKAGE};end`;
}

export function createSignedOAuthStateCookie(
  payload: Omit<OAuthStatePayload, 'exp' | 'client'> & { client?: OAuthClientType },
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): string {
  const client: OAuthClientType = payload.client === 'android' ? 'android' : 'web';
  const full: OAuthStatePayload = {
    state: payload.state,
    codeVerifier: payload.codeVerifier,
    returnTo: sanitizeReturnTo(payload.returnTo),
    client,
    ...(client === 'android' && payload.nonceChallenge
      ? { nonceChallenge: payload.nonceChallenge }
      : {}),
    exp: Math.floor(nowMs) + GOOGLE_OAUTH_COOKIE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getOAuthStateSigningKey(env))
    .update(encoded, 'utf8')
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function decodeSignedOAuthStateCookie(
  cookieValue: string | undefined | null,
  env: AuthEnv = process.env
): Partial<OAuthStatePayload> | null {
  if (!cookieValue) return null;
  const dotIdx = cookieValue.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = cookieValue.slice(0, dotIdx);
  const sig = cookieValue.slice(dotIdx + 1);
  if (!encoded || !sig) return null;

  let expectedSig: string;
  try {
    expectedSig = crypto
      .createHmac('sha256', getOAuthStateSigningKey(env))
      .update(encoded, 'utf8')
      .digest('base64url');
  } catch {
    return null;
  }

  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    return JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<OAuthStatePayload>;
  } catch {
    return null;
  }
}

/**
 * Inspects the HMAC-signed OAuth state cookie to identify the initiating client
 * even when Google returns an error callback without a valid code/state pair.
 */
export function peekOAuthClientFromCookie(
  cookieValue: string | undefined | null,
  env: AuthEnv = process.env
): OAuthClientType {
  const parsed = decodeSignedOAuthStateCookie(cookieValue, env);
  return parsed?.client === 'android' ? 'android' : 'web';
}

export function verifySignedOAuthStateCookie(
  cookieValue: string | undefined | null,
  expectedState: string | undefined | null,
  nowMs: number = Date.now(),
  env: AuthEnv = process.env
): OAuthStatePayload | null {
  if (!cookieValue || !expectedState) return null;
  const parsed = decodeSignedOAuthStateCookie(cookieValue, env);
  if (!parsed) return null;

  if (
    typeof parsed.state !== 'string' ||
    typeof parsed.codeVerifier !== 'string' ||
    typeof parsed.returnTo !== 'string' ||
    typeof parsed.exp !== 'number'
  ) {
    return null;
  }
  if (nowMs >= parsed.exp) return null;

  const stateActual = Buffer.from(expectedState, 'utf8');
  const stateStored = Buffer.from(parsed.state, 'utf8');
  if (
    stateActual.length !== stateStored.length ||
    !crypto.timingSafeEqual(stateActual, stateStored)
  ) {
    return null;
  }

  const client: OAuthClientType = parsed.client === 'android' ? 'android' : 'web';
  const nonceChallenge =
    client === 'android' && isValidNonceChallenge(parsed.nonceChallenge)
      ? parsed.nonceChallenge
      : undefined;
  if (client === 'android' && !nonceChallenge) {
    return null;
  }

  return {
    state: parsed.state,
    codeVerifier: parsed.codeVerifier,
    returnTo: sanitizeReturnTo(parsed.returnTo),
    client,
    ...(nonceChallenge ? { nonceChallenge } : {}),
    exp: parsed.exp,
  };
}

export function buildGoogleAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export async function exchangeGoogleCodeForProfile(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetcher?: typeof fetch;
}): Promise<GoogleProfile> {
  const fetchImpl = params.fetcher ?? globalThis.fetch;

  const tokenRes = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: params.codeVerifier,
    }).toString(),
    signal: AbortSignal.timeout(GOOGLE_OAUTH_TIMEOUT_MS),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed (HTTP ${tokenRes.status})`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: unknown };
  const accessToken = typeof tokenData.access_token === 'string' ? tokenData.access_token : '';
  if (!accessToken) {
    throw new Error('Google token response did not include access_token');
  }

  const userInfoRes = await fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_OAUTH_TIMEOUT_MS),
  });

  if (!userInfoRes.ok) {
    throw new Error(`Google userinfo request failed (HTTP ${userInfoRes.status})`);
  }

  const info = (await userInfoRes.json()) as {
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
  };

  const sub = typeof info.sub === 'string' ? info.sub.trim() : '';
  const email = typeof info.email === 'string' ? info.email.trim().toLowerCase() : '';
  const emailVerified = info.email_verified === true;
  if (!sub || !email) {
    throw new Error('Google userinfo response missing sub or email');
  }

  return {
    sub,
    email,
    emailVerified,
    ...(typeof info.name === 'string' && info.name.trim() ? { name: info.name.trim() } : {}),
  };
}

/**
 * Resolves an authenticated Google profile to a zNews user:
 * 1. Existing `(google, sub)` link -> return linked user.
 * 2. Verified email matching existing user -> auto-link Google account and return user.
 * 3. New email -> atomically create user with auto-generated unique username and link Google account.
 */
export function resolveOrCreateGoogleUser(
  repo: SqliteNewsRepository,
  profile: GoogleProfile,
  nowMs: number = Date.now()
): UserRecord {
  const existingLink = repo.findOAuthAccount('google', profile.sub);
  if (existingLink) {
    const linkedUser = repo.getUserById(existingLink.userId);
    if (linkedUser) {
      return linkedUser;
    }
  }

  if (profile.emailVerified) {
    const existingByEmail = repo.getUserByEmail(profile.email);
    if (existingByEmail) {
      repo.linkOAuthAccount({
        provider: 'google',
        providerAccountId: profile.sub,
        userId: existingByEmail.id,
        email: profile.email,
        nowMs,
      });
      return existingByEmail;
    }
  }

  return repo.createUserWithOAuth({
    email: profile.email,
    provider: 'google',
    providerAccountId: profile.sub,
    nowMs,
  });
}
