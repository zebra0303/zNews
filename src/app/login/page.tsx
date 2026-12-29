import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { sanitizeReturnTo } from '@/domain/auth';
import { getAuthenticatedSessionFromCookie, SESSION_COOKIE_NAME } from '@/server/auth';
import { isGoogleOAuthConfigured } from '@/server/google-oauth';

export const metadata: Metadata = {
  title: '로그인 — zNews',
  description: 'zNews 계정으로 로그인하여 맞춤 테크·과학·수학 뉴스를 확인하세요.',
};

interface LoginPageProps {
  searchParams: Promise<{ next?: string; error?: string; expired?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const cookieStore = await cookies();
  const auth = getAuthenticatedSessionFromCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  const params = await searchParams;
  const nextPath = sanitizeReturnTo(params.next);

  if (auth) {
    redirect(nextPath);
  }

  return (
    <AuthForm
      mode="login"
      googleAuthEnabled={isGoogleOAuthConfigured()}
      nextPath={nextPath}
      initialError={params.error ?? null}
      sessionExpired={params.expired === '1'}
    />
  );
}
