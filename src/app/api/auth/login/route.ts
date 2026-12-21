import { NextResponse, type NextRequest } from 'next/server';
import {
  clearLoginFailures,
  createSessionToken,
  getClientRateLimitKey,
  isAuthEnabled,
  isLoginRateLimited,
  isSecureRequest,
  recordLoginFailure,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  verifyAdminPassword,
} from '@/server/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json(
      { ok: true, authEnabled: false, authenticated: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const rateKey = getClientRateLimitKey(request);
  if (isLoginRateLimited(rateKey)) {
    return NextResponse.json(
      { error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '잘못된 요청 형식입니다.' }, { status: 400 });
  }

  const password =
    body &&
    typeof body === 'object' &&
    typeof (body as { password?: unknown }).password === 'string'
      ? (body as { password: string }).password
      : '';

  if (!verifyAdminPassword(password)) {
    recordLoginFailure(rateKey);
    return NextResponse.json(
      { error: '비밀번호가 올바르지 않습니다.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  clearLoginFailures(rateKey);
  const token = createSessionToken();
  const response = NextResponse.json(
    { ok: true, authEnabled: true, authenticated: true },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(request),
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });

  return response;
}
