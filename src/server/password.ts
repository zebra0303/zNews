import crypto from 'node:crypto';

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const HASH_PREFIX = 'scrypt';

const DUMMY_PASSWORD_HASH = hashPasswordSync('znews-dummy-password-for-timing-equalization');

function formatHash(n: number, r: number, p: number, salt: Buffer, derived: Buffer): string {
  return `${HASH_PREFIX}$${n}$${r}$${p}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function parseHash(
  stored: string
): { n: number; r: number; p: number; salt: Buffer; expected: Buffer } | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== HASH_PREFIX) return null;

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const expectedHex = parts[5];

  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    n > 1_048_576 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 16 ||
    !/^[0-9a-f]+$/i.test(saltHex) ||
    !/^[0-9a-f]+$/i.test(expectedHex) ||
    saltHex.length < 16 ||
    expectedHex.length < 32
  ) {
    return null;
  }

  return {
    n,
    r,
    p,
    salt: Buffer.from(saltHex, 'hex'),
    expected: Buffer.from(expectedHex, 'hex'),
  };
}

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

/**
 * Hashes a password with Node.js `crypto.scrypt` and a random 16-byte salt.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = await scryptAsync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return formatHash(SCRYPT_N, SCRYPT_R, SCRYPT_P, salt, derived);
}

/**
 * Synchronous variant reserved exclusively for synchronous SQLite legacy migration.
 */
export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return formatHash(SCRYPT_N, SCRYPT_R, SCRYPT_P, salt, derived);
}

/**
 * Verifies a candidate password against a stored `scrypt` hash in constant time.
 */
export async function verifyPassword(
  candidate: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  if (!candidate || !storedHash) return false;
  const parsed = parseHash(storedHash);
  if (!parsed) return false;

  try {
    const derived = await scryptAsync(candidate, parsed.salt, parsed.expected.length, {
      N: parsed.n,
      r: parsed.r,
      p: parsed.p,
    });
    if (derived.length !== parsed.expected.length) return false;
    return crypto.timingSafeEqual(derived, parsed.expected);
  } catch {
    return false;
  }
}

/**
 * Executes a constant-cost scrypt derivation when an account does not exist or has no password,
 * reducing user-enumeration timing signals.
 */
export async function verifyPasswordAgainstDummy(candidate: string): Promise<void> {
  await verifyPassword(candidate || 'placeholder', DUMMY_PASSWORD_HASH);
}
