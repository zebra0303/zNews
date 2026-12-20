import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  colorScheme: 'light dark',
};

export const metadata: Metadata = {
  title: 'zNews — 나만의 맞춤 테크·과학·수학 뉴스',
  description:
    '관심 키워드와 시간 감쇠 가중치를 기반으로 한·영 테크, 과학, 수학 최신 기사를 큐레이션하는 로컬 우선 뉴스 리더입니다.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
