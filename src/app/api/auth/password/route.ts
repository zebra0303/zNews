import { NextResponse, type NextRequest } from 'next/server';
import { validateNewPassword } from '@/domain/auth';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { hashPassword, verifyPassword } from '@/server/password';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: '잘못된 요청 형식입니다.' }, { status: 400 });
  }

  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const currentPassword = typeof record.currentPassword === 'string' ? record.currentPassword : '';
  const newPassword = typeof record.newPassword === 'string' ? record.newPassword : '';

  const passwordError = validateNewPassword(newPassword);
  if (passwordError) {
    return NextResponse.json(
      { error: passwordError },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (auth.userRecord.passwordHash) {
    if (!currentPassword) {
      return NextResponse.json(
        { error: '현재 비밀번호를 입력해 주세요.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const valid = await verifyPassword(currentPassword, auth.userRecord.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { error: '현재 비밀번호가 올바르지 않습니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  const repo = getServerRepository();
  const nextHash = await hashPassword(newPassword);
  repo.updateUserPassword(auth.user.id, nextHash, false);
  repo.deleteOtherUserSessions(auth.user.id, auth.session.id);

  const refreshedUser = repo.getUserById(auth.user.id);
  const authUser = refreshedUser
    ? repo.toAuthUser(refreshedUser)
    : {
        ...auth.user,
        mustChangePassword: false,
        hasPassword: true,
      };

  const response = NextResponse.json(
    { ok: true, user: authUser },
    { headers: { 'Cache-Control': 'no-store' } }
  );
  return applySlidingSessionIfNeeded(request, response, auth, repo);
}
