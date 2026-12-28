'use client';

import { cn } from '@zebra/core';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useId } from 'react';
import {
  COLOR_THEME_OPTIONS,
  type ColorThemeId,
  DEFAULT_COLOR_THEME,
  DEFAULT_THEME_MODE,
  THEME_MODE_OPTIONS,
  type ThemeMode,
} from '@/domain/theme';

export interface ThemeSettingsSectionProps {
  colorTheme?: ColorThemeId;
  themeMode?: ThemeMode;
  onSelectColorTheme: (theme: ColorThemeId) => Promise<void>;
  onSelectThemeMode: (mode: ThemeMode) => Promise<void>;
}

export function ThemeSettingsSection({
  colorTheme,
  themeMode,
  onSelectColorTheme,
  onSelectThemeMode,
}: ThemeSettingsSectionProps) {
  const headingId = useId();
  const activeMode = themeMode ?? DEFAULT_THEME_MODE;
  const activeTheme = colorTheme ?? DEFAULT_COLOR_THEME;

  return (
    <section
      id="admin-theme"
      aria-labelledby={headingId}
      className="scroll-mt-28 rounded-xl border border-stone-200/90 bg-white p-4 sm:p-5 dark:border-zinc-800/85 dark:bg-[#12141a]"
    >
      <div className="flex flex-col gap-3 border-b border-stone-200/75 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
        <div>
          <h2
            id={headingId}
            className="flex items-center gap-2 text-base font-bold tracking-tight text-zinc-950 dark:text-white"
          >
            <Palette className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>컬러 테마 &amp; 외관 모드</span>
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-zinc-400">
            선택한 컬러 테마와 라이트/다크 모드는 서버에 저장되어 웹과 모바일 앱 전체에 즉시
            적용됩니다.
          </p>
        </div>

        <div
          role="group"
          aria-label="외관 모드 선택"
          className="inline-flex shrink-0 items-center self-start rounded-xl border border-stone-200/90 bg-stone-100/80 p-1 sm:self-auto dark:border-zinc-800 dark:bg-zinc-950"
        >
          {THEME_MODE_OPTIONS.map((mode) => {
            const active = activeMode === mode.id;
            const ModeIcon = mode.id === 'light' ? Sun : mode.id === 'dark' ? Moon : Monitor;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                onClick={() => void onSelectThemeMode(mode.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all',
                  active
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                )}
              >
                <ModeIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{mode.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="group"
        aria-label="컬러 테마 선택"
        className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
      >
        {COLOR_THEME_OPTIONS.map((theme) => {
          const selected = activeTheme === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              aria-pressed={selected}
              onClick={() => void onSelectColorTheme(theme.id)}
              className={cn(
                'group flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all',
                selected
                  ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/40 dark:border-indigo-400 dark:bg-indigo-500/15 dark:ring-indigo-400/40'
                  : 'border-stone-200/90 bg-stone-50/60 hover:border-stone-300 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950/40 dark:hover:border-zinc-700 dark:hover:bg-zinc-900'
              )}
            >
              <div className="flex w-full items-center justify-between">
                <span
                  className="h-7 w-7 rounded-full shadow-xs ring-2 ring-white dark:ring-zinc-900"
                  style={{
                    background: `linear-gradient(135deg, ${theme.swatchPrimary}, ${theme.swatchSecondary})`,
                  }}
                  aria-hidden="true"
                />
                {selected && (
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white dark:bg-indigo-500">
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-100">
                  {theme.name}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                  {theme.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
