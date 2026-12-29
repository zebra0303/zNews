import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import localFont from 'next/font/local';
import { PwaRegister } from '@/components/pwa-register';
import { DEFAULT_COLOR_THEME, DEFAULT_THEME_MODE } from '@/domain/theme';
import { getAuthenticatedSessionFromCookie, SESSION_COOKIE_NAME } from '@/server/auth';
import { getServerRepository } from '@/server/sqlite-repository';
import './globals.css';

// Self-host Pretendard Variable via next/font/local so offline PWA caches and Android WebView always render Pretendard
const pretendard = localFont({
  src: '../../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2',
  variable: '--font-pretendard',
  display: 'swap',
  weight: '45 920',
});

// Enable edge-to-edge safe-area insets on mobile PWA and WebView viewports
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf9f6' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0c0f' },
  ],
};

export const metadata: Metadata = {
  title: 'zNews — 나만의 맞춤 테크·과학·수학 뉴스',
  description:
    '관심 키워드와 시간 감쇠 가중치를 기반으로 한·영 테크, 과학, 수학 최신 기사를 큐레이션하는 뉴스 리더입니다.',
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
    const cookieStore = await cookies();
    const auth = getAuthenticatedSessionFromCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
    if (auth) {
      const settings = await getServerRepository().forUser(auth.user.id).getSettings();
      if (settings.colorTheme) colorTheme = settings.colorTheme;
      if (settings.themeMode) themeMode = settings.themeMode;
    }
  } catch {
    // Fall back to default theme during static prerendering or unavailable DB.
  }

  return (
    <html
      lang="ko"
      className={pretendard.variable}
      data-color-theme={colorTheme}
      data-theme-mode={themeMode}
    >
      <body className="min-h-dvh font-sans">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
