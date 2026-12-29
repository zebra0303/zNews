// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyThemeToDocument } from './theme';

describe('applyThemeToDocument', () => {
  afterEach(() => {
    delete (window as Window & { zNewsAndroid?: unknown }).zNewsAndroid;
    delete document.documentElement.dataset.colorTheme;
    delete document.documentElement.dataset.themeMode;
    delete document.documentElement.dataset.androidApp;
  });

  it('sets root dataset attributes and notifies Android bridge when present', () => {
    const onThemeChanged = vi.fn();
    (window as Window & { zNewsAndroid?: { onThemeChanged: typeof onThemeChanged } }).zNewsAndroid =
      {
        onThemeChanged,
      };

    applyThemeToDocument('emerald', 'dark');

    expect(document.documentElement.dataset.colorTheme).toBe('emerald');
    expect(document.documentElement.dataset.themeMode).toBe('dark');
    expect(document.documentElement.dataset.androidApp).toBe('true');
    expect(onThemeChanged).toHaveBeenCalledWith('emerald', 'dark');
  });

  it('does not throw when Android bridge throws or is absent', () => {
    applyThemeToDocument('ocean', 'light');
    expect(document.documentElement.dataset.colorTheme).toBe('ocean');
    expect(document.documentElement.dataset.themeMode).toBe('light');
    expect(document.documentElement.dataset.androidApp).toBeUndefined();

    (window as Window & { zNewsAndroid?: { onThemeChanged: () => void } }).zNewsAndroid = {
      onThemeChanged: () => {
        throw new Error('bridge unavailable');
      },
    };
    expect(() => applyThemeToDocument('rose', 'system')).not.toThrow();
    expect(document.documentElement.dataset.colorTheme).toBe('rose');
  });
});
