// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LANGUAGE_COOKIE_NAME,
  parseHeaderPreferencesFromCookie,
  readHeaderPreferencesCookie,
  SORT_ORDER_COOKIE_NAME,
  writeLanguageCookie,
  writeSortOrderCookie,
} from './preferences-cookie';

describe('preferences-cookie', () => {
  beforeEach(() => {
    document.cookie = `${SORT_ORDER_COOKIE_NAME}=; Path=/; Max-Age=0`;
    document.cookie = `${LANGUAGE_COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  it('parses valid sortOrder and language cookies and ignores invalid values', () => {
    expect(parseHeaderPreferencesFromCookie('foo=bar; znews_sort=latest; znews_lang=ko')).toEqual({
      sortOrder: 'latest',
      language: 'ko',
    });

    expect(parseHeaderPreferencesFromCookie('znews_sort=bogus; znews_lang=jp')).toEqual({});
  });

  it('writes and reads sortOrder and language cookies via document.cookie', () => {
    expect(readHeaderPreferencesCookie()).toEqual({});

    writeSortOrderCookie('latest');
    writeLanguageCookie('en');

    expect(readHeaderPreferencesCookie()).toEqual({
      sortOrder: 'latest',
      language: 'en',
    });

    writeSortOrderCookie('recommended');
    writeLanguageCookie('all');

    expect(readHeaderPreferencesCookie()).toEqual({
      sortOrder: 'recommended',
      language: 'all',
    });
  });
});
