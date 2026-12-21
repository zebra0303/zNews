import type { FeedLanguageFilter, FeedSortOrder } from './types';

export const SORT_ORDER_COOKIE_NAME = 'znews_sort';
export const LANGUAGE_COOKIE_NAME = 'znews_lang';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 1 year

export interface HeaderCookiePreferences {
  sortOrder?: FeedSortOrder;
  language?: FeedLanguageFilter;
}

export function isValidSortOrder(value: string | undefined | null): value is FeedSortOrder {
  return value === 'recommended' || value === 'latest';
}

export function isValidLanguageFilter(
  value: string | undefined | null
): value is FeedLanguageFilter {
  return value === 'all' || value === 'ko' || value === 'en';
}

/**
 * Parses header sort/language preferences from a raw `Cookie` header or `document.cookie` string.
 */
export function parseHeaderPreferencesFromCookie(cookieString: string): HeaderCookiePreferences {
  const result: HeaderCookiePreferences = {};
  if (!cookieString) return result;

  for (const part of cookieString.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const rawKey = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    let decodedVal = rawVal;
    try {
      decodedVal = decodeURIComponent(rawVal);
    } catch {
      // Use raw value if malformed percent-encoding.
    }

    if (rawKey === SORT_ORDER_COOKIE_NAME && isValidSortOrder(decodedVal)) {
      result.sortOrder = decodedVal;
    } else if (rawKey === LANGUAGE_COOKIE_NAME && isValidLanguageFilter(decodedVal)) {
      result.language = decodedVal;
    }
  }

  return result;
}

/**
 * Reads persisted header sort/language preferences from `document.cookie` on the client.
 */
export function readHeaderPreferencesCookie(): HeaderCookiePreferences {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
    return {};
  }
  return parseHeaderPreferencesFromCookie(document.cookie);
}

function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  const secureAttr =
    typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secureAttr}`;
}

export function writeSortOrderCookie(sortOrder: FeedSortOrder): void {
  writeCookie(SORT_ORDER_COOKIE_NAME, sortOrder);
}

export function writeLanguageCookie(language: FeedLanguageFilter): void {
  writeCookie(LANGUAGE_COOKIE_NAME, language);
}
