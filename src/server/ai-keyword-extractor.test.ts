import { describe, expect, it, vi } from 'vitest';
import {
  applyCachedKeywordsToArticles,
  extractArticleKeywordsWithAI,
  extractBodyExcerptFromHtml,
  sanitizeAiKeywords,
} from './ai-keyword-extractor';
import { SqliteNewsRepository } from './sqlite-repository';

describe('ai-keyword-extractor', () => {
  it('extracts clean body paragraphs from HTML while stripping scripts and nav', () => {
    const html = `
      <html>
        <head><style>.a { color: red; }</style></head>
        <body>
          <nav><p>홈 | 뉴스 | 로그인 | 구독하기 | 메뉴</p></nav>
          <article>
            <script>console.log('noise');</script>
            <p>엔비디아의 AI 칩 독점 구도에 아마존 트레이니엄과 구글 TPU가 도전장을 내밀었다.</p>
            <p>빅테크 기업들은 자체 AI칩 도입으로 추론 비용을 크게 절감하고 있다.</p>
          </article>
          <footer><p>Copyright 2026 Example News</p></footer>
        </body>
      </html>
    `;
    const excerpt = extractBodyExcerptFromHtml(html);
    expect(excerpt).toContain('엔비디아');
    expect(excerpt).toContain('트레이니엄');
    expect(excerpt).toContain('구글 TPU');
    expect(excerpt).not.toContain('console.log');
    expect(excerpt).not.toContain('Copyright');
  });

  it('sanitizes AI-returned keywords by rejecting counters, predicates, and duplicates', () => {
    const cleaned = sanitizeAiKeywords(
      ['엔비디아', '3분', '분의 1', '가격이라니', '시작됐다', '구글 TPU', '구글 tpu', '트레이니엄'],
      6
    );
    expect(cleaned).toEqual(['엔비디아', '구글 TPU', '트레이니엄']);
  });

  it('falls back to upgraded heuristic extractor when GEMINI_API_KEY is not configured', async () => {
    const result = await extractArticleKeywordsWithAI(
      {
        articleId: 'art-no-key',
        title:
          '엔비디아 3분의 1 가격이라니… 아마존 트레이니엄·구글 TPU로 자체 AI칩 전쟁 시작됐다 - 매일경제',
        summary: 'AI 에이전트 확산 속에서 자체 AI칩 도입이 빨라지고 있다.',
      },
      { apiKey: '', skipMemoryCache: true }
    );

    expect(result.source).toBe('heuristic');
    expect(result.keywords).toContain('엔비디아');
    expect(result.keywords).toContain('트레이니엄');
    expect(result.keywords).not.toContain('3분');
    expect(result.keywords).not.toContain('가격이라니');
    expect(result.keywords).not.toContain('시작됐다');
  });

  it('calls Gemini API with article body excerpt, caches in SQLite, and serves subsequent requests from cache', async () => {
    const repo = new SqliteNewsRepository(':memory:');
    try {
      const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://example.com/ai-chips')) {
          return new Response(
            '<html><body><article><p>아마존 트레이니엄2와 구글 TPU가 엔비디아 GPU 대비 추론 비용을 대폭 낮추며 자체 AI칩 경쟁이 가열되고 있다.</p></article></body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          const headers = init?.headers as Record<string, string>;
          expect(headers['x-goog-api-key']).toBe('test-secret-key');
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          keywords: [
                            '엔비디아',
                            '트레이니엄',
                            '구글 TPU',
                            '자체 AI칩',
                            'AI 칩 수출 규제',
                            'AI 에이전트',
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not Found', { status: 404 });
      }) as unknown as typeof fetch;

      const first = await extractArticleKeywordsWithAI(
        {
          articleId: 'art-gemini-1',
          title: '엔비디아 3분의 1 가격이라니… 자체 AI칩 전쟁 시작됐다',
          url: 'https://example.com/ai-chips',
          language: 'ko',
        },
        {
          apiKey: 'test-secret-key',
          fetcher: mockFetch,
          repo,
          skipMemoryCache: true,
        }
      );

      expect(first.source).toBe('gemini');
      expect(first.keywords).toEqual([
        '엔비디아',
        '트레이니엄',
        '구글 TPU',
        '자체 AI칩',
        'AI 칩 수출 규제',
        'AI 에이전트',
      ]);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Second call hits SQLite cache without calling Gemini again
      const second = await extractArticleKeywordsWithAI(
        {
          articleId: 'art-gemini-1',
          title: '엔비디아 3분의 1 가격이라니… 자체 AI칩 전쟁 시작됐다',
          url: 'https://example.com/ai-chips',
          language: 'ko',
        },
        {
          apiKey: 'test-secret-key',
          fetcher: mockFetch,
          repo,
          skipMemoryCache: true,
        }
      );

      expect(second.source).toBe('cache');
      expect(second.keywords).toEqual(first.keywords);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      repo.close();
    }
  });

  it('falls back gracefully to heuristic extractor if Gemini returns an HTTP error', async () => {
    const mockFetch = vi.fn(
      async () => new Response('Rate limited', { status: 429 })
    ) as unknown as typeof fetch;

    const result = await extractArticleKeywordsWithAI(
      {
        articleId: 'art-gemini-err',
        title: '구글 TPU와 엔비디아 GPU 성능 비교',
      },
      {
        apiKey: 'test-secret-key',
        fetcher: mockFetch,
        skipMemoryCache: true,
      }
    );

    expect(result.source).toBe('heuristic');
    expect(result.keywords).toContain('엔비디아');
  });

  it('persists updated event keywords in SQLite via updateEventKeywords', async () => {
    const repo = new SqliteNewsRepository(':memory:');
    try {
      const user = repo.createUser({
        username: 'ai_test',
        email: 'ai_test@example.com',
        passwordHash: null,
      });
      const userRepo = repo.forUser(user.id);
      await userRepo.addEvent({
        id: 'ev-1',
        articleId: 'art-1',
        keywords: ['엔비디아'],
        weight: 1.0,
        type: 'click',
        timestamp: Date.now(),
      });

      await userRepo.updateEventKeywords('ev-1', ['엔비디아', '트레이니엄', '구글 TPU']);
      const events = await userRepo.getEvents();
      expect(events[0].keywords).toEqual(['엔비디아', '트레이니엄', '구글 TPU']);
    } finally {
      repo.close();
    }
  });

  it('hydrates cached AI keywords onto feed articles in a single batch lookup', () => {
    const repo = new SqliteNewsRepository(':memory:');
    try {
      repo.setCachedArticleKeywords('art-cached', ['엔비디아', '트레이니엄', '구글 TPU'], 'gemini');
      const hydrated = applyCachedKeywordsToArticles(
        [
          {
            id: 'art-cached',
            title: 'AI 칩 기사',
            summary: '요약',
            url: 'https://example.com/1',
            source: 'google-news-ko',
            sourceLabel: '매일경제',
            category: 'tech',
            language: 'ko',
            publishedAt: new Date().toISOString(),
            keywords: ['AI'],
          },
          {
            id: 'art-uncached',
            title: '미캐시 기사',
            summary: '요약',
            url: 'https://example.com/2',
            source: 'hn',
            sourceLabel: 'Hacker News',
            category: 'tech',
            language: 'en',
            publishedAt: new Date().toISOString(),
            keywords: ['Rust'],
          },
        ],
        repo
      );

      expect(hydrated[0].keywords).toEqual(['엔비디아', '트레이니엄', '구글 TPU']);
      expect(hydrated[1].keywords).toEqual(['Rust']);
    } finally {
      repo.close();
    }
  });
});
