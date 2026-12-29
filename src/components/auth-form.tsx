'use client';

import { Eye, EyeOff, Loader2, LogIn, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useId, useState } from 'react';
import {
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  validateSignupInput,
} from '@/domain/auth';

export interface AuthFormProps {
  mode: 'login' | 'signup';
  googleAuthEnabled: boolean;
  nextPath: string;
  initialError?: string | null;
  sessionExpired?: boolean;
}

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_cancelled: 'Google 로그인이 취소되었습니다.',
  google_state_invalid: '보안 검증에 실패했습니다. 다시 시도해 주세요.',
  google_failed: 'Google 계정 인증 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  google_email_unverified: '인증된 Google 이메일 계정만 사용할 수 있습니다.',
  google_not_configured: '현재 서버에 Google 소셜 로그인이 설정되지 않았습니다.',
};

function GoogleLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function AuthForm({
  mode,
  googleAuthEnabled,
  nextPath,
  initialError = null,
  sessionExpired = false,
}: AuthFormProps) {
  const isSignup = mode === 'signup';
  const identifierId = useId();
  const usernameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const confirmPasswordId = useId();

  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const initialBanner =
    (initialError && GOOGLE_ERROR_MESSAGES[initialError]) ||
    (sessionExpired ? '7일간 활동이 없어 자동 로그아웃되었습니다. 다시 로그인해 주세요.' : null);
  const [error, setError] = useState<string | null>(initialBanner);

  const googleStartHref =
    nextPath && nextPath !== '/'
      ? `/api/auth/google/start?next=${encodeURIComponent(nextPath)}`
      : '/api/auth/google/start';

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (isSignup) {
      const validation = validateSignupInput({ username, email, password });
      if (!validation.valid) {
        setError(validation.error);
        return;
      }
      if (password !== confirmPassword) {
        setError('비밀번호 확인이 일치하지 않습니다.');
        return;
      }

      setIsSubmitting(true);
      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: validation.username,
            email: validation.email,
            password: validation.password,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
        if (!res.ok || !data.ok) {
          setError(data.error ?? '회원가입에 실패했습니다.');
          setIsSubmitting(false);
          return;
        }
        window.location.assign(nextPath || '/');
      } catch {
        setError('회원가입 요청 중 오류가 발생했습니다.');
        setIsSubmitting(false);
      }
      return;
    }

    if (!identifier.trim() || !password) {
      setError('아이디(이메일)와 비밀번호를 모두 입력해 주세요.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean };
      if (!res.ok || !data.ok) {
        setError(data.error ?? '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.');
        setIsSubmitting(false);
        return;
      }
      window.location.assign(nextPath || '/');
    } catch {
      setError('로그인 요청 중 오류가 발생했습니다.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#faf9f6] px-4 py-10 text-zinc-900 dark:bg-[#0b0c0f] dark:text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-stone-200/90 bg-white p-6 shadow-xl sm:p-8 dark:border-zinc-800 dark:bg-[#12141a]">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-lg font-black tracking-tighter text-white shadow-sm dark:from-indigo-500 dark:to-violet-500">
            z
          </span>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-zinc-950 dark:text-white">
              {isSignup ? 'zNews 회원가입' : 'zNews 로그인'}
            </h1>
            <p className="mt-0.5 text-xs text-stone-600 dark:text-zinc-400">
              {isSignup
                ? '계정을 만들고 나만의 관심 키워드로 뉴스를 모아보세요.'
                : '맞춤 테크·과학·수학 뉴스를 보려면 로그인이 필요합니다.'}
            </p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200"
          >
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
          {isSignup ? (
            <>
              <div>
                <label
                  htmlFor={usernameId}
                  className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  아이디
                </label>
                <input
                  id={usernameId}
                  name="username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={`영문 소문자·숫자·밑줄 (${USERNAME_MIN_LENGTH}~${USERNAME_MAX_LENGTH}자)`}
                  required
                  className="min-h-11 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                />
              </div>

              <div>
                <label
                  htmlFor={emailId}
                  className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  이메일
                </label>
                <input
                  id={emailId}
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  autoCapitalize="none"
                  placeholder="you@example.com"
                  required
                  className="min-h-11 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                />
              </div>
            </>
          ) : (
            <div>
              <label
                htmlFor={identifierId}
                className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                아이디 또는 이메일
              </label>
              <input
                id={identifierId}
                name="identifier"
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                placeholder="madgf 또는 zebra0303@gmail.com"
                required
                className="min-h-11 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
            </div>
          )}

          <div>
            <label
              htmlFor={passwordId}
              className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              비밀번호
            </label>
            <div className="relative">
              <input
                id={passwordId}
                name="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder={isSignup ? `${PASSWORD_MIN_LENGTH}자 이상 입력` : '비밀번호 입력'}
                required
                className="min-h-11 w-full rounded-xl border border-zinc-300 bg-zinc-50 py-2.5 pr-11 pl-3.5 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {isSignup && (
            <div>
              <label
                htmlFor={confirmPasswordId}
                className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                비밀번호 확인
              </label>
              <input
                id={confirmPasswordId}
                name="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="비밀번호를 한 번 더 입력"
                required
                className="min-h-11 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-sm dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            로그인 상태는 7일간 유지되며, 7일간 활동이 없으면 자동으로 로그아웃됩니다.
          </p>

          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55 dark:bg-indigo-500 dark:hover:bg-indigo-400"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : isSignup ? (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            ) : (
              <LogIn className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{isSignup ? '회원가입' : '로그인'}</span>
          </button>
        </form>

        {googleAuthEnabled && (
          <div className="mt-5">
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-stone-200 dark:border-zinc-800" />
              <span className="mx-3 shrink-0 text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                또는
              </span>
              <div className="flex-grow border-t border-stone-200 dark:border-zinc-800" />
            </div>

            <a
              href={googleStartHref}
              className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-800 shadow-xs transition-colors hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              <GoogleLogo />
              <span>{isSignup ? 'Google 계정으로 시작하기' : 'Google 계정으로 계속하기'}</span>
            </a>
          </div>
        )}

        <div className="mt-6 border-t border-stone-200/80 pt-4 text-center text-xs text-stone-600 dark:border-zinc-800 dark:text-zinc-400">
          {isSignup ? (
            <>
              이미 계정이 있으신가요?{' '}
              <Link
                href={
                  nextPath && nextPath !== '/'
                    ? `/login?next=${encodeURIComponent(nextPath)}`
                    : '/login'
                }
                className="font-bold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                로그인
              </Link>
            </>
          ) : (
            <>
              처음 방문하셨나요?{' '}
              <Link
                href={
                  nextPath && nextPath !== '/'
                    ? `/signup?next=${encodeURIComponent(nextPath)}`
                    : '/signup'
                }
                className="font-bold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                회원가입
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
