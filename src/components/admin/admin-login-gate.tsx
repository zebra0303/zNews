'use client';

import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useId, useState } from 'react';

export interface AdminLoginGateProps {
  onLogin: (password: string) => Promise<{ ok: boolean; error?: string }>;
}

export function AdminLoginGate({ onLogin }: AdminLoginGateProps) {
  const passwordInputId = useId();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password || isLoggingIn) return;
    setIsLoggingIn(true);
    setLoginError(null);
    const result = await onLogin(password);
    setIsLoggingIn(false);
    if (!result.ok) {
      setLoginError(result.error ?? '비밀번호가 올바르지 않습니다.');
    } else {
      setPassword('');
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#faf9f6] px-4 py-10 text-zinc-900 dark:bg-[#0b0c0f] dark:text-zinc-100">
      <div className="w-full max-w-sm rounded-2xl border border-stone-200/90 bg-white p-6 shadow-lg dark:border-zinc-800 dark:bg-[#12141a]">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-extrabold tracking-tight text-zinc-950 dark:text-white">
              zNews 관리자 로그인
            </h1>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              키워드·제외 규칙 및 설정 관리를 위해 비밀번호를 입력하세요.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
          <div>
            <label
              htmlFor={passwordInputId}
              className="mb-1.5 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
            >
              비밀번호
            </label>
            <div className="relative">
              {/* 16px mobile input avoids iOS Safari auto-zoom */}
              <input
                id={passwordInputId}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                placeholder="관리자 비밀번호 입력"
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

          {loginError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200"
            >
              {loginError}
            </p>
          )}

          <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
            세션은 30일간 유지되며, 뉴스 조회 활동 시 만료일이 자동으로 연장됩니다.
          </p>

          <button
            type="submit"
            disabled={isLoggingIn || password.length === 0}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-indigo-500 dark:hover:bg-indigo-400"
          >
            {isLoggingIn && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>로그인</span>
          </button>
        </form>

        <div className="mt-4 border-t border-zinc-100 pt-3 text-center dark:border-zinc-800">
          <Link
            href="/"
            className="text-xs font-semibold text-zinc-500 hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-300"
          >
            ← 뉴스 피드로 돌아가기
          </Link>
        </div>
      </div>
    </div>
  );
}
