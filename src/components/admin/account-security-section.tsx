'use client';

import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { type AuthUser, PASSWORD_MIN_LENGTH, validateNewPassword } from '@/domain/auth';

export interface AccountSecuritySectionProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onNotify?: (message: string, tone: 'info' | 'success' | 'warning') => void;
}

export function AccountSecuritySection({
  user,
  onUserUpdated,
  onNotify,
}: AccountSecuritySectionProps) {
  const headingId = useId();
  const currentPasswordId = useId();
  const newPasswordId = useId();
  const confirmPasswordId = useId();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setError(null);
    setSuccessMessage(null);

    if (user.hasPassword && !currentPassword) {
      setError('현재 비밀번호를 입력해 주세요.');
      return;
    }
    const passwordError = validateNewPassword(newPassword);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('새 비밀번호 확인이 일치하지 않습니다.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: user.hasPassword ? currentPassword : '',
          newPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: AuthUser;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        setError(data.error ?? '비밀번호 변경에 실패했습니다.');
        setIsSaving(false);
        return;
      }

      onUserUpdated(data.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const msg = user.hasPassword
        ? '비밀번호가 변경되었습니다. 다른 기기의 세션은 로그아웃되었습니다.'
        : '비밀번호가 설정되었습니다.';
      setSuccessMessage(msg);
      onNotify?.(msg, 'success');
    } catch {
      setError('비밀번호 변경 요청 중 오류가 발생했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section id="admin-account" aria-labelledby={headingId} className="scroll-mt-28">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2
          id={headingId}
          className="text-base font-bold tracking-tight text-zinc-950 dark:text-white"
        >
          계정 &amp; 비밀번호 보안
        </h2>
        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200">
          {user.role === 'admin' ? '관리자' : '일반 회원'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-stone-200/90 bg-white p-5 dark:border-zinc-800/85 dark:bg-[#12141a]">
          <h3 className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            로그인 계정 정보
          </h3>

          <dl className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-3 border-b border-stone-100 pb-2.5 dark:border-zinc-800">
              <dt className="flex items-center gap-1.5 font-medium text-stone-600 dark:text-zinc-400">
                <User className="h-3.5 w-3.5" aria-hidden="true" />
                아이디
              </dt>
              <dd className="font-bold text-zinc-950 dark:text-white">{user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-stone-100 pb-2.5 dark:border-zinc-800">
              <dt className="flex items-center gap-1.5 font-medium text-stone-600 dark:text-zinc-400">
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                이메일
              </dt>
              <dd className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                {user.email}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-1.5 font-medium text-stone-600 dark:text-zinc-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Google 연동
              </dt>
              <dd>
                {user.hasGoogleLinked ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    연결됨
                  </span>
                ) : (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600 dark:bg-zinc-800 dark:text-zinc-300">
                    미연결
                  </span>
                )}
              </dd>
            </div>
          </dl>

          <p className="mt-4 rounded-xl bg-stone-50 px-3 py-2.5 text-[11px] leading-relaxed text-stone-600 dark:bg-zinc-950/70 dark:text-zinc-400">
            로그인 세션은 마지막 활동 시점으로부터 <strong className="font-semibold">7일간</strong>{' '}
            유지되며, 7일간 아무런 활동이 없으면 자동으로 로그아웃됩니다.
          </p>
        </div>

        <div className="rounded-xl border border-stone-200/90 bg-white p-5 dark:border-zinc-800/85 dark:bg-[#12141a]">
          <h3 className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            <KeyRound className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            {user.hasPassword ? '비밀번호 변경' : '비밀번호 최초 설정'}
          </h3>

          {user.mustChangePassword && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>임시 비밀번호를 사용 중입니다. 안전한 새 비밀번호로 변경해 주세요.</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-4 space-y-3" noValidate>
            {user.hasPassword && (
              <div>
                <label
                  htmlFor={currentPasswordId}
                  className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
                >
                  현재 비밀번호
                </label>
                <input
                  id={currentPasswordId}
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="현재 비밀번호 입력"
                  className="min-h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
                />
              </div>
            )}

            <div>
              <label
                htmlFor={newPasswordId}
                className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                새 비밀번호
              </label>
              <input
                id={newPasswordId}
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={`${PASSWORD_MIN_LENGTH}자 이상 입력`}
                className="min-h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
            </div>

            <div>
              <label
                htmlFor={confirmPasswordId}
                className="mb-1 block text-xs font-semibold text-zinc-700 dark:text-zinc-300"
              >
                새 비밀번호 확인
              </label>
              <input
                id={confirmPasswordId}
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="새 비밀번호를 한 번 더 입력"
                className="min-h-10 w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-base text-zinc-950 placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white focus:outline-none sm:text-xs dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-indigo-400 dark:focus:bg-zinc-900"
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200"
              >
                {error}
              </p>
            )}
            {successMessage && (
              <p
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-200"
              >
                {successMessage}
              </p>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-500 dark:hover:bg-indigo-400"
            >
              {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{user.hasPassword ? '비밀번호 변경' : '비밀번호 설정'}</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
