export type UserRole = 'admin' | 'user';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  mustChangePassword: boolean;
  hasPassword: boolean;
  hasGoogleLinked: boolean;
  createdAt: number;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  user: AuthUser | null;
  googleAuthEnabled: boolean;
}

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 24;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const SESSION_DAYS = 7;

const USERNAME_RE = /^[a-z0-9_]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): string | null {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return '아이디를 입력해 주세요.';
  }
  if (normalized.length < USERNAME_MIN_LENGTH || normalized.length > USERNAME_MAX_LENGTH) {
    return `아이디는 ${USERNAME_MIN_LENGTH}~${USERNAME_MAX_LENGTH}자로 입력해 주세요.`;
  }
  if (!USERNAME_RE.test(normalized)) {
    return '아이디는 영문 소문자, 숫자, 밑줄(_)만 사용할 수 있습니다.';
  }
  return null;
}

export function validateEmail(raw: string): string | null {
  const normalized = normalizeEmail(raw);
  if (!normalized) {
    return '이메일을 입력해 주세요.';
  }
  if (normalized.length > EMAIL_MAX_LENGTH || !EMAIL_RE.test(normalized)) {
    return '올바른 이메일 주소를 입력해 주세요.';
  }
  return null;
}

export function validateNewPassword(raw: string): string | null {
  if (!raw) {
    return '비밀번호를 입력해 주세요.';
  }
  if (raw.length < PASSWORD_MIN_LENGTH) {
    return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다.`;
  }
  if (raw.length > PASSWORD_MAX_LENGTH) {
    return `비밀번호는 ${PASSWORD_MAX_LENGTH}자 이하로 입력해 주세요.`;
  }
  return null;
}

export type SignupField = 'username' | 'email' | 'password';

export type SignupValidationResult =
  | {
      valid: true;
      username: string;
      email: string;
      password: string;
    }
  | {
      valid: false;
      error: string;
      fieldErrors: Partial<Record<SignupField, string>>;
    };

export function validateSignupInput(input: {
  username: string;
  email: string;
  password: string;
}): SignupValidationResult {
  const username = normalizeUsername(input.username);
  const email = normalizeEmail(input.email);
  const password = input.password;

  const fieldErrors: Partial<Record<SignupField, string>> = {};
  const usernameError = validateUsername(username);
  const emailError = validateEmail(email);
  const passwordError = validateNewPassword(password);

  if (usernameError) fieldErrors.username = usernameError;
  if (emailError) fieldErrors.email = emailError;
  if (passwordError) fieldErrors.password = passwordError;

  const firstError = usernameError ?? emailError ?? passwordError;
  if (firstError) {
    return { valid: false, error: firstError, fieldErrors };
  }

  return { valid: true, username, email, password };
}

/**
 * Derives a safe base username (3..18 chars, `[a-z0-9_]`) from an email address
 * for automatic account creation via OAuth providers.
 */
export function deriveUsernameBaseFromEmail(email: string): string {
  const normalized = normalizeEmail(email);
  const localPart = normalized.split('@')[0] ?? '';
  let base = localPart
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (base.length > 18) {
    base = base.slice(0, 18).replace(/_+$/g, '');
  }
  if (base.length < USERNAME_MIN_LENGTH) {
    base = `${base || 'user'}`.padEnd(USERNAME_MIN_LENGTH, '0');
    if (base.length < USERNAME_MIN_LENGTH) {
      base = 'user';
    }
  }
  return base;
}

/**
 * Prevents open redirects by allowing only relative app paths starting with a single `/`.
 */
export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  // Reject control characters or scheme-like tricks
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return '/';
  }
  // Avoid redirecting back to auth pages after login
  if (
    trimmed === '/login' ||
    trimmed.startsWith('/login?') ||
    trimmed === '/signup' ||
    trimmed.startsWith('/signup?')
  ) {
    return '/';
  }
  return trimmed;
}
