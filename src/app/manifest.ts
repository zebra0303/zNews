import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'zNews — 나만의 맞춤 테크·과학·수학 뉴스',
    short_name: 'zNews',
    description:
      '관심 키워드와 시간 감쇠 가중치로 한·영 최신 기사를 큐레이션하고 오프라인에서도 읽을 수 있는 개인 뉴스 리더',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#09090b',
    theme_color: '#4f46e5',
    lang: 'ko',
    categories: ['news', 'productivity'],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
