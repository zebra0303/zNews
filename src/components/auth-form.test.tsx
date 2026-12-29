// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthForm } from './auth-form';

describe('AuthForm', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders login form with 7-day session notice, expired banner, and Google link when enabled', () => {
    render(
      <AuthForm mode="login" googleAuthEnabled={true} nextPath="/admin" sessionExpired={true} />
    );

    expect(screen.getByRole('heading', { name: 'zNews 로그인' })).toBeInTheDocument();
    const identifierInput = screen.getByLabelText('아이디 또는 이메일');
    expect(identifierInput).toHaveAttribute('placeholder', '아이디 또는 이메일 입력');
    expect(identifierInput.getAttribute('placeholder')).not.toMatch(/madgf|zebra0303/i);
    expect(screen.getByRole('alert')).toHaveTextContent('7일간 활동이 없어 자동 로그아웃');
    expect(screen.getByText(/7일간 유지/)).toBeInTheDocument();

    const googleLink = screen.getByRole('link', { name: 'Google 계정으로 계속하기' });
    expect(googleLink).toHaveAttribute('href', '/api/auth/google/start?next=%2Fadmin');
    expect(screen.getByRole('link', { name: '회원가입' })).toHaveAttribute(
      'href',
      '/signup?next=%2Fadmin'
    );
  });

  it('hides Google button when not configured and validates signup input', async () => {
    render(<AuthForm mode="signup" googleAuthEnabled={false} nextPath="/" />);

    expect(screen.queryByRole('link', { name: /Google/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('아이디'), { target: { value: 'ab' } });
    fireEvent.change(screen.getByLabelText('이메일'), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: '12345678' } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: '회원가입' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('3~24자');

    fireEvent.change(screen.getByLabelText('아이디'), { target: { value: 'valid_user' } });
    fireEvent.change(screen.getByLabelText('비밀번호 확인'), { target: { value: 'mismatch!' } });
    fireEvent.click(screen.getByRole('button', { name: '회원가입' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '비밀번호 확인이 일치하지 않습니다.'
    );
  });

  it('shows server error messages when login fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.' }),
            {
              status: 401,
              headers: { 'content-type': 'application/json' },
            }
          )
      )
    );

    render(<AuthForm mode="login" googleAuthEnabled={false} nextPath="/" />);
    fireEvent.change(screen.getByLabelText('아이디 또는 이메일'), { target: { value: 'madgf' } });
    fireEvent.change(screen.getByLabelText('비밀번호'), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.'
      );
    });
  });
});
