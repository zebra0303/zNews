import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AdminDashboard } from '@/components/admin-dashboard';
import { getAuthenticatedSessionFromCookie, SESSION_COOKIE_NAME } from '@/server/auth';

export const metadata: Metadata = {
  title: '관리자 — zNews',
  description: 'Top 30 관심 키워드 랭킹 편집, 제외 필터 규칙 관리, 계정 보안 및 시간 감쇠 설정.',
};

export default async function AdminPage() {
  const cookieStore = await cookies();
  const auth = getAuthenticatedSessionFromCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!auth) {
    redirect('/login?next=/admin');
  }

  return <AdminDashboard initialUser={auth.user} />;
}
