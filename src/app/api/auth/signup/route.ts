import { NextResponse, type NextRequest } from 'next/server';
import { validateSignupInput } from '@/domain/auth';
import { checkSignupRateLimit, createLoginSession, getClientRateLimitKey } from '@/server/auth';
import { hashPassword } from '@/server/password';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rateKey = getClientRateLimitKey(request);
  if (!checkSignupRateLimit(rateKey)) {
    return NextResponse.json(
      { error: '회원가입 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' },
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
  const rawUsername = typeof record.username === 'string' ? record.username : '';
  const rawEmail = typeof record.email === 'string' ? record.email : '';
  const rawPassword = typeof record.password === 'string' ? record.password : '';

  const validation = validateSignupInput({
    username: rawUsername,
    email: rawEmail,
    password: rawPassword,
  });

  if (!validation.valid) {
    return NextResponse.json(
      { error: validation.error, fieldErrors: validation.fieldErrors },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const repo = getServerRepository();
  if (repo.getUserByUsername(validation.username)) {
    return NextResponse.json(
      {
        error: '이미 사용 중인 아이디입니다.',
        fieldErrors: { username: '이미 사용 중인 아이디입니다.' },
      },
      { status: 409, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  if (repo.getUserByEmail(validation.email)) {
    return NextResponse.json(
      {
        error: '이미 가입된 이메일입니다.',
        fieldErrors: { email: '이미 가입된 이메일입니다.' },
      },
      { status: 409, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const passwordHash = await hashPassword(validation.password);
  let user;
  try {
    user = repo.createUser({
      username: validation.username,
      email: validation.email,
      passwordHash,
      role: 'user',
      mustChangePassword: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      return NextResponse.json(
        { error: '이미 사용 중인 아이디 또는 이메일입니다.' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    throw err;
  }

  const authUser = repo.toAuthUser(user);
  const response = NextResponse.json(
    { ok: true, authenticated: true, user: authUser },
    { status: 201, headers: { 'Cache-Control': 'no-store' } }
  );
  createLoginSession(user.id, response, request, repo);
  return response;
}
