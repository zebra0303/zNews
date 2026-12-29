import { NextResponse, type NextRequest } from 'next/server';
import {
  clearLoginFailures,
  createLoginSession,
  getClientRateLimitKey,
  isLoginRateLimited,
  recordLoginFailure,
} from '@/server/auth';
import { verifyPassword, verifyPasswordAgainstDummy } from '@/server/password';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const INVALID_CREDENTIALS_MESSAGE = '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.';

export async function POST(request: NextRequest) {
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

  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawIdentifier =
    typeof record.identifier === 'string'
      ? record.identifier
      : typeof record.username === 'string'
        ? record.username
        : typeof record.email === 'string'
          ? record.email
          : '';
  const password = typeof record.password === 'string' ? record.password : '';

  const identifier = rawIdentifier.trim().toLowerCase();
  if (!identifier || !password) {
    return NextResponse.json(
      { error: '아이디(이메일)와 비밀번호를 모두 입력해 주세요.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const repo = getServerRepository();
  const user = repo.getUserByIdentifier(identifier);
  if (!user || !user.passwordHash) {
    await verifyPasswordAgainstDummy(password);
    recordLoginFailure(rateKey);
    return NextResponse.json(
      { error: INVALID_CREDENTIALS_MESSAGE },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    recordLoginFailure(rateKey);
    return NextResponse.json(
      { error: INVALID_CREDENTIALS_MESSAGE },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  clearLoginFailures(rateKey);
  const authUser = repo.toAuthUser(user);
  const response = NextResponse.json(
    { ok: true, authenticated: true, user: authUser },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  createLoginSession(user.id, response, request, repo);

  return response;
}
