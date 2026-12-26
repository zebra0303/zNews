import type { Metadata, Viewport } from 'next';
import { PwaRegister } from '@/components/pwa-register';
import { DEFAULT_COLOR_THEME, DEFAULT_THEME_MODE } from '@/domain/theme';
import { getServerRepository } from '@/server/sqlite-repository';
import './globals.css';

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafafa' },
    { media: '(prefers-color-scheme: dark)', color: '#09090b' },
  ],
};

export const metadata: Metadata = {
  title: 'zNews — 나만의 맞춤 테크·과학·수학 뉴스',
  description:
    '관심 키워드와 시간 감쇠 가중치를 기반으로 한·영 테크, 과학, 수학 최신 기사를 큐레이션하는 로컬 우선 뉴스 리더입니다.',
  applicationName: 'zNews',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'zNews',
  },
  formatDetection: {
    telephone: false,
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let colorTheme = DEFAULT_COLOR_THEME;
  let themeMode = DEFAULT_THEME_MODE;
  try {
    const settings = await getServerRepository().getSettings();
    if (settings.colorTheme) colorTheme = settings.colorTheme;
    if (settings.themeMode) themeMode = settings.themeMode;
  } catch {
    // Fall back to default theme during static prerendering or unavailable DB.
  }

  return (
    <html lang="ko" data-color-theme={colorTheme} data-theme-mode={themeMode}>
      <body className="min-h-dvh">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
