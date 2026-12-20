import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Article } from '@/domain/types';
import {
  enrichArticlesWithOpenGraph,
  isPublicHttpUrl,
  parseOpenGraphMeta,
} from '@/server/og-enricher';

function makeArticle(overrides: Partial<Article> & Pick<Article, 'id' | 'url'>): Article {
  return {
    id: overrides.id,
    title: overrides.title ?? 'Sample Article',
    summary: overrides.summary ?? 'Hacker News · 120 points · 45 comments',
    url: overrides.url,
    source: overrides.source ?? 'hn',
    sourceLabel: overrides.sourceLabel ?? 'Hacker News',
    category: overrides.category ?? 'tech',
    language: overrides.language ?? 'en',
    publishedAt: overrides.publishedAt ?? '2026-12-20T00:00:00.000Z',
    keywords: overrides.keywords ?? ['tech'],
    originKeyword: overrides.originKeyword,
    imageUrl: overrides.imageUrl,
  };
}

function streamResponse(
  chunks: string[],
  contentType = 'text/html; charset=utf-8',
  status = 200
): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('isPublicHttpUrl', () => {
  it('accepts public http and https URLs', () => {
    expect(isPublicHttpUrl('https://example.com/article')).toBe(true);
    expect(isPublicHttpUrl('http://news.example.org/path?a=1')).toBe(true);
    expect(isPublicHttpUrl('https://172.32.0.1/public')).toBe(true);
    expect(isPublicHttpUrl('https://100.128.0.1/public')).toBe(true);
  });

  it('rejects non-http schemes, localhost, internal domains, private IPv4, and private IPv6', () => {
    const blocked = [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'ftp://example.com/file',
      '/relative/path',
      'http://localhost/admin',
      'https://app.localhost/path',
      'http://printer.local/status',
      'http://metadata.internal/latest',
      'http://127.0.0.1:8080/',
      'http://10.0.0.5/internal',
      'http://172.16.0.1/',
      'http://172.31.255.254/',
      'http://192.168.1.10/',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/',
      'http://100.127.255.254/',
      'http://0.0.0.0/',
      'http://[::1]/',
      'http://[fc00::1]/',
      'http://[fd12:3456::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
    ];
    for (const url of blocked) {
      expect(isPublicHttpUrl(url), `expected ${url} to be blocked`).toBe(false);
    }
  });
});

describe('parseOpenGraphMeta', () => {
  it('extracts og:image and og:description regardless of attribute order or quotes', () => {
    const html = `<!doctype html><html><head>
      <meta content="/assets/hero.jpg?w=1200&amp;q=80" property="og:image" />
      <meta name='description' content='Fallback description that is definitely long enough.' />
      <meta content="Deep dive into &amp; compiler optimization techniques for WebAssembly runtimes." property='og:description' />
    </head><body></body></html>`;

    const meta = parseOpenGraphMeta(html, 'https://blog.example.com/posts/wasm');
    expect(meta).toEqual({
      imageUrl: 'https://blog.example.com/assets/hero.jpg?w=1200&q=80',
      description: 'Deep dive into & compiler optimization techniques for WebAssembly runtimes.',
    });
  });

  it('falls back to twitter:image and meta description, blocks private image URLs, ignores short boilerplate, and caps description at 240 chars', () => {
    const longDesc = `Practical benchmark results ${'a'.repeat(260)}`;
    const html = `<html><head>
      <meta property="og:image" content="http://127.0.0.1/secret.png" />
      <meta name="twitter:image" content="https://cdn.example.com/card.webp" />
      <meta property="og:description" content="Too short" />
      <meta name="description" content="${longDesc}" />
    </head></html>`;

    const meta = parseOpenGraphMeta(html, 'https://blog.example.com/posts/bench');
    expect(meta.imageUrl).toBe('https://cdn.example.com/card.webp');
    expect(meta.description).toBeDefined();
    expect(meta.description!.length).toBeLessThanOrEqual(240);
    expect(meta.description!.endsWith('…')).toBe(true);
  });
});

describe('enrichArticlesWithOpenGraph', () => {
  it('enriches eligible HN articles, preserves points/comments suffix, respects cache, and skips excluded hosts/pdf/existing image', async () => {
    const eligibleUrl = 'https://og-test-enrich.example.com/post-1';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === eligibleUrl) {
        return streamResponse([
          '<html><head><meta property="og:image" content="https://cdn.example.com/og-1.jpg">',
          '<meta property="og:description" content="A concise technical overview of distributed storage engines."></head>',
          `<body>${'x'.repeat(100_000)}</body></html>`,
        ]);
      }
      return new Response('unexpected fetch', { status: 500 });
    });

    const input: Article[] = [
      makeArticle({
        id: 'hn-1',
        url: eligibleUrl,
        summary: 'Hacker News · 240 points · 88 comments',
      }),
      makeArticle({
        id: 'hn-has-img',
        url: 'https://og-test-enrich.example.com/already-has-img',
        imageUrl: 'https://cdn.example.com/existing.jpg',
      }),
      makeArticle({ id: 'hn-yc', url: 'https://news.ycombinator.com/item?id=123' }),
      makeArticle({ id: 'hn-arxiv', url: 'https://arxiv.org/abs/2612.12345' }),
      makeArticle({ id: 'hn-gnews', url: 'https://news.google.com/rss/articles/abc' }),
      makeArticle({ id: 'hn-pdf', url: 'https://og-test-enrich.example.com/paper.pdf' }),
      makeArticle({ id: 'hn-ssrf', url: 'http://192.168.1.50/secret' }),
    ];

    const first = await enrichArticlesWithOpenGraph(input, { maxArticles: 12, concurrency: 4 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(first[0].imageUrl).toBe('https://cdn.example.com/og-1.jpg');
    expect(first[0].summary).toBe(
      'A concise technical overview of distributed storage engines. (240 points · 88 comments)'
    );
    expect(first[1].imageUrl).toBe('https://cdn.example.com/existing.jpg');
    expect(first[2].imageUrl).toBeUndefined();

    // Second call should hit TTL cache without refetching
    const second = await enrichArticlesWithOpenGraph([input[0]]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(second[0].imageUrl).toBe('https://cdn.example.com/og-1.jpg');
  });

  it('caps reads at 64 KB, skips non-HTML responses, blocks redirects to private hosts, and never throws on network failures', async () => {
    const bigUrl = 'https://og-test-cap.example.com/huge-no-head-close';
    const binUrl = 'https://og-test-cap.example.com/image';
    const failUrl = 'https://og-test-cap.example.com/timeout';
    const redirUrl = 'https://og-test-cap.example.com/redirect-private';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === bigUrl) {
        const earlyHead =
          '<html><head><meta property="og:image" content="https://cdn.example.com/early.jpg">';
        const filler = 'z'.repeat(80 * 1024);
        const after64Kb =
          '<meta property="og:description" content="Should never be read because it sits past 64KB limit."></head>';
        return streamResponse([earlyHead, filler, after64Kb]);
      }
      if (url === binUrl) {
        return new Response('binary', { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (url === failUrl) {
        throw new Error('network timeout');
      }
      if (url === redirUrl) {
        const res = new Response(
          '<html><head><meta property="og:image" content="https://cdn.example.com/no.jpg"></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } }
        );
        Object.defineProperty(res, 'url', { value: 'http://127.0.0.1/internal' });
        return res;
      }
      return new Response('not found', { status: 404 });
    });

    const input: Article[] = [
      makeArticle({ id: 'big', url: bigUrl, summary: 'Hacker News · 10 points · 2 comments' }),
      makeArticle({ id: 'bin', url: binUrl, summary: 'Hacker News · 5 points · 1 comments' }),
      makeArticle({ id: 'fail', url: failUrl, summary: 'Hacker News · 3 points · 0 comments' }),
      makeArticle({ id: 'redir', url: redirUrl, summary: 'Hacker News · 9 points · 4 comments' }),
    ];

    const result = await enrichArticlesWithOpenGraph(input);
    expect(result[0].imageUrl).toBe('https://cdn.example.com/early.jpg');
    expect(result[0].summary).toBe('Hacker News · 10 points · 2 comments');
    expect(result[1].imageUrl).toBeUndefined();
    expect(result[2].imageUrl).toBeUndefined();
    expect(result[3].imageUrl).toBeUndefined();
  });
});
