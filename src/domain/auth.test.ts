import { describe, expect, it } from 'vitest';
import {
  deriveUsernameBaseFromEmail,
  normalizeEmail,
  normalizeUsername,
  sanitizeReturnTo,
  validateEmail,
  validateNewPassword,
  validateSignupInput,
  validateUsername,
} from './auth';

describe('auth domain helpers', () => {
  it('normalizes and validates usernames', () => {
    expect(normalizeUsername('  MadGF_01  ')).toBe('madgf_01');
    expect(validateUsername('madgf')).toBeNull();
    expect(validateUsername('user_123')).toBeNull();
    expect(validateUsername('')).toBeTruthy();
    expect(validateUsername('ab')).toBeTruthy();
    expect(validateUsername('a'.repeat(25))).toBeTruthy();
    expect(validateUsername('user-name')).toBeTruthy();
    expect(validateUsername('한글아이디')).toBeTruthy();
  });

  it('normalizes and validates emails', () => {
    expect(normalizeEmail('  Zebra0303@Gmail.COM ')).toBe('zebra0303@gmail.com');
    expect(validateEmail('zebra0303@gmail.com')).toBeNull();
    expect(validateEmail('')).toBeTruthy();
    expect(validateEmail('not-an-email')).toBeTruthy();
    expect(validateEmail('a@b.c')).toBeTruthy();
    expect(validateEmail(`${'a'.repeat(250)}@example.com`)).toBeTruthy();
  });

  it('validates new passwords and full signup input', () => {
    expect(validateNewPassword('12345678')).toBeNull();
    expect(validateNewPassword('1234567')).toBeTruthy();
    expect(validateNewPassword('')).toBeTruthy();
    expect(validateNewPassword('a'.repeat(129))).toBeTruthy();

    const ok = validateSignupInput({
      username: ' Alice_01 ',
      email: ' ALICE@Example.com ',
      password: 'strong-password-1',
    });
    expect(ok).toEqual({
      valid: true,
      username: 'alice_01',
      email: 'alice@example.com',
      password: 'strong-password-1',
    });

    const bad = validateSignupInput({
      username: 'x',
      email: 'bad',
      password: '123',
    });
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.fieldErrors.username).toBeTruthy();
      expect(bad.fieldErrors.email).toBeTruthy();
      expect(bad.fieldErrors.password).toBeTruthy();
    }
  });

  it('derives safe base usernames from emails', () => {
    expect(deriveUsernameBaseFromEmail('Alice.Smith+news@gmail.com')).toBe('alice_smith_news');
    expect(deriveUsernameBaseFromEmail('a@gmail.com')).toBe('a00');
    expect(deriveUsernameBaseFromEmail('...@gmail.com')).toBe('user');
    const longBase = deriveUsernameBaseFromEmail('very.long.email.address.here@example.com');
    expect(longBase.length).toBeLessThanOrEqual(18);
    expect(longBase).toMatch(/^[a-z0-9_]+$/);
  });

  it('sanitizes returnTo paths against open redirects', () => {
    expect(sanitizeReturnTo('/admin')).toBe('/admin');
    expect(sanitizeReturnTo('/?tab=tech')).toBe('/?tab=tech');
    expect(sanitizeReturnTo(null)).toBe('/');
    expect(sanitizeReturnTo('')).toBe('/');
    expect(sanitizeReturnTo('https://evil.example/')).toBe('/');
    expect(sanitizeReturnTo('//evil.example/path')).toBe('/');
    expect(sanitizeReturnTo('/\\evil.example')).toBe('/');
    expect(sanitizeReturnTo('/login')).toBe('/');
    expect(sanitizeReturnTo('/signup?next=/admin')).toBe('/');
  });
});
