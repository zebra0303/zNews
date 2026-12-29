import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/auth-form';
import { sanitizeReturnTo } from '@/domain/auth';
import { getAuthenticatedSessionFromCookie, SESSION_COOKIE_NAME } from '@/server/auth';
import { isGoogleOAuthConfigured } from '@/server/google-oauth';

export const metadata: Metadata = {
  title: '회원가입 — zNews',
  description: 'zNews 회원가입으로 나만의 관심 키워드 기반 맞춤 뉴스를 받아보세요.',
};

interface SignupPageProps {
  searchParams: Promise<{ next?: string; error?: string }>;
}

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const cookieStore = await cookies();
  const auth = getAuthenticatedSessionFromCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  const params = await searchParams;
  const nextPath = sanitizeReturnTo(params.next);

  if (auth) {
    redirect(nextPath);
  }

  return (
    <AuthForm
      mode="signup"
      googleAuthEnabled={isGoogleOAuthConfigured()}
      nextPath={nextPath}
      initialError={params.error ?? null}
    />
  );
}
