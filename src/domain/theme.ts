export type ColorThemeId = 'indigo' | 'ocean' | 'emerald' | 'amber' | 'rose' | 'slate';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ColorThemeOption {
  id: ColorThemeId;
  name: string;
  description: string;
  swatchPrimary: string;
  swatchSecondary: string;
}

export const DEFAULT_COLOR_THEME: ColorThemeId = 'indigo';
export const DEFAULT_THEME_MODE: ThemeMode = 'system';

export const COLOR_THEME_OPTIONS: readonly ColorThemeOption[] = [
  {
    id: 'indigo',
    name: '인디고 바이올렛',
    description: '기본 zNews 시그니처',
    swatchPrimary: '#4f46e5',
    swatchSecondary: '#7c3aed',
  },
  {
    id: 'ocean',
    name: '오션 블루',
    description: '시원하고 선명한 블루',
    swatchPrimary: '#0284c7',
    swatchSecondary: '#06b6d4',
  },
  {
    id: 'emerald',
    name: '에메랄드',
    description: '눈이 편안한 그린',
    swatchPrimary: '#059669',
    swatchSecondary: '#10b981',
  },
  {
    id: 'amber',
    name: '앰버 페이퍼',
    description: '따뜻한 에디토리얼 톤',
    swatchPrimary: '#d97706',
    swatchSecondary: '#ea580c',
  },
  {
    id: 'rose',
    name: '로즈 크림슨',
    description: '감각적인 매거진 포인트',
    swatchPrimary: '#e11d48',
    swatchSecondary: '#ec4899',
  },
  {
    id: 'slate',
    name: '모노 슬레이트',
    description: '미니멀 무채색 톤',
    swatchPrimary: '#334155',
    swatchSecondary: '#64748b',
  },
];

export const THEME_MODE_OPTIONS: ReadonlyArray<{ id: ThemeMode; label: string }> = [
  { id: 'system', label: '시스템 설정' },
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
];

const VALID_COLOR_THEMES = new Set<ColorThemeId>(COLOR_THEME_OPTIONS.map((t) => t.id));
const VALID_THEME_MODES = new Set<ThemeMode>(THEME_MODE_OPTIONS.map((m) => m.id));

export function isValidColorTheme(value: unknown): value is ColorThemeId {
  return typeof value === 'string' && VALID_COLOR_THEMES.has(value as ColorThemeId);
}

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && VALID_THEME_MODES.has(value as ThemeMode);
}

interface AndroidThemeBridge {
  onThemeChanged?: (colorTheme: string, themeMode: string) => void;
}

export function syncAndroidAppMarker(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if ('zNewsAndroid' in window) {
    document.documentElement.dataset.androidApp = 'true';
  }
}

export function applyThemeToDocument(
  colorTheme: ColorThemeId = DEFAULT_COLOR_THEME,
  themeMode: ThemeMode = DEFAULT_THEME_MODE
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.colorTheme = colorTheme;
  root.dataset.themeMode = themeMode;

  if (typeof window !== 'undefined') {
    syncAndroidAppMarker();
    const bridge = (window as Window & { zNewsAndroid?: AndroidThemeBridge }).zNewsAndroid;
    if (typeof bridge?.onThemeChanged === 'function') {
      try {
        bridge.onThemeChanged(colorTheme, themeMode);
      } catch {
        // Ignore native bridge invocation failures gracefully.
      }
    }
  }
}
