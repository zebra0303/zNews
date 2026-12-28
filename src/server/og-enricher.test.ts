import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Article } from '@/domain/types';
import {
  applyCachedMetaToArticles,
  enrichArticlesWithOpenGraph,
  isPublicHttpUrl,
  parseOpenGraphMeta,
} from '@/server/og-enricher';
import { SqliteNewsRepository } from '@/server/sqlite-repository';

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
      'http://192.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1/',
      'http://100.127.255.254/',
      'http://198.18.0.1/',
      'http://198.19.255.254/',
      'http://224.0.0.1/',
      'http://240.0.0.1/',
      'http://0.0.0.0/',
      'http://[::1]/',
      'http://[::]/',
      'http://[fc00::1]/',
      'http://[fd12:3456::1]/',
      'http://[fe80::1]/',
      'http://[fe81::1]/',
      'http://[febf::1]/',
      'http://[64:ff9b::1]/',
      'http://[ff02::1]/',
      'http://[::ffff:127.0.0.1]/',
      // Additional RFC 6890 / IPv6 special-purpose ranges enforced via @zebra/core/server
      'http://192.0.2.1/',
      'http://198.51.100.1/',
      'http://203.0.113.1/',
      'http://[2001:db8::1]/',
      'http://[2001::1]/',
      'http://[2002:7f00:1::1]/',
      'http://[100::1]/',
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

  it('extracts og:image:secure_url, link image_src, JSON-LD, twitter:description, and falls back to lead paragraph when meta duplicates title', () => {
    const ldHtml = `<html><head>
      <link rel="image_src" href="/images/link-hero.png" />
      <meta name="twitter:description" content="A detailed breakdown of kernel memory allocators in production." />
    </head></html>`;
    expect(parseOpenGraphMeta(ldHtml, 'https://sys.example.com/post')).toEqual({
      imageUrl: 'https://sys.example.com/images/link-hero.png',
      description: 'A detailed breakdown of kernel memory allocators in production.',
    });

    const jsonLdAndLeadHtml = `<html><head>
      <meta property="og:description" content="차세대 광자 반도체 개발 성공" />
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"NewsArticle","image":{"url":"https://img.example.com/photon.jpg"}}
      </script>
    </head><body>
      <nav><p>구독 로그인 회원가입</p></nav>
      <article>
        <p>국내 연구진이 기존 실리콘 칩 대비 전력 소모를 90% 줄인 차세대 광자 반도체 소자를 구현했습니다.</p>
      </article>
    </body></html>`;

    const meta = parseOpenGraphMeta(jsonLdAndLeadHtml, 'https://news.example.com/photon', {
      title: '차세대 광자 반도체 개발 성공',
    });
    expect(meta.imageUrl).toBe('https://img.example.com/photon.jpg');
    expect(meta.description).toContain('전력 소모를 90% 줄인 차세대 광자 반도체 소자');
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
        summary: 'Already has a complete descriptive summary and thumbnail image.',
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

  it('caps reads at 192 KB, skips non-HTML responses, blocks 302 redirects to private hosts, follows safe 301 redirects, enforces hop limit, and never throws on network failures', async () => {
    const bigUrl = 'https://og-test-cap.example.com/huge-no-head-close';
    const binUrl = 'https://og-test-cap.example.com/image';
    const failUrl = 'https://og-test-cap.example.com/timeout';
    const blockedRedirUrl = 'https://og-test-cap.example.com/redirect-private';
    const safeRedirUrl = 'https://og-test-cap.example.com/redirect-public';
    const safeDestUrl = 'https://public-dest.example.com/story';
    const loopUrl = 'https://og-test-cap.example.com/redirect-loop';

    const requestedUrls: string[] = [];

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      expect(init?.redirect).toBe('manual');

      if (url === bigUrl) {
        const earlyHead =
          '<html><head><meta property="og:image" content="https://cdn.example.com/early.jpg">';
        const filler = 'z'.repeat(210 * 1024);
        const afterLimit =
          '<meta property="og:description" content="Should never be read because it sits past 192KB limit."></head>';
        return streamResponse([earlyHead, filler, afterLimit]);
      }
      if (url === binUrl) {
        return new Response('binary', { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (url === failUrl) {
        throw new Error('network timeout');
      }
      if (url === blockedRedirUrl) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/internal' },
        });
      }
      if (url === safeRedirUrl) {
        return new Response(null, {
          status: 301,
          headers: { location: safeDestUrl },
        });
      }
      if (url === safeDestUrl) {
        return new Response(
          '<html><head><meta property="og:image" content="/hero.webp"><meta property="og:description" content="Redirected article with rich public OpenGraph metadata."></head></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      if (url.startsWith(loopUrl)) {
        const step = Number(new URL(url).searchParams.get('step') ?? '0');
        return new Response(null, {
          status: 302,
          headers: { location: `${loopUrl}?step=${step + 1}` },
        });
      }
      return new Response('not found', { status: 404 });
    });

    const input: Article[] = [
      makeArticle({ id: 'big', url: bigUrl, summary: 'Hacker News · 10 points · 2 comments' }),
      makeArticle({ id: 'bin', url: binUrl, summary: 'Hacker News · 5 points · 1 comments' }),
      makeArticle({ id: 'fail', url: failUrl, summary: 'Hacker News · 3 points · 0 comments' }),
      makeArticle({
        id: 'blocked-redir',
        url: blockedRedirUrl,
        summary: 'Hacker News · 9 points · 4 comments',
      }),
      makeArticle({
        id: 'safe-redir',
        url: safeRedirUrl,
        summary: 'Hacker News · 42 points · 7 comments',
      }),
      makeArticle({
        id: 'loop-redir',
        url: `${loopUrl}?step=0`,
        summary: 'Hacker News · 1 points · 0 comments',
      }),
    ];

    const result = await enrichArticlesWithOpenGraph(input, { concurrency: 1 });
    expect(result[0].imageUrl).toBe('https://cdn.example.com/early.jpg');
    expect(result[0].summary).toBe('Hacker News · 10 points · 2 comments');
    expect(result[1].imageUrl).toBeUndefined();
    expect(result[2].imageUrl).toBeUndefined();
    expect(result[3].imageUrl).toBeUndefined();
    expect(result[4].imageUrl).toBe('https://public-dest.example.com/hero.webp');
    expect(result[4].summary).toBe(
      'Redirected article with rich public OpenGraph metadata. (42 points · 7 comments)'
    );
    expect(result[5].imageUrl).toBeUndefined();

    // Blocked internal redirect must fetch only once and never follow 127.0.0.1
    expect(requestedUrls.filter((u) => u === blockedRedirUrl)).toHaveLength(1);
    expect(requestedUrls.some((u) => u.includes('127.0.0.1'))).toBe(false);
    // Loop stops after 4 hops (5 requests total: step=0..step=4)
    expect(requestedUrls.filter((u) => u.startsWith(loopUrl))).toHaveLength(5);
    expect(fetchSpy).toHaveBeenCalledTimes(11);
  });

  it('persists enriched metadata to SQLite article_meta cache and hydrates subsequent feed loads without refetching', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-og-sqlite-'));
    const repo = new SqliteNewsRepository(path.join(dir, 'meta.db'));
    try {
      const targetUrl = 'https://sqlite-cache-test.example.com/story-42';
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(
            '<html><head><meta property="og:image" content="https://cdn.example.com/story-42.webp"><meta property="og:description" content="Persistent OpenGraph summary stored in SQLite article_meta table."></head></html>',
            { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
          )
        );

      const rawArticle = makeArticle({
        id: 'art_sqlite_42',
        url: targetUrl,
        source: 'korean-rss',
        sourceLabel: '전자신문',
        summary: '',
      });

      const enriched = await enrichArticlesWithOpenGraph([rawArticle], { repo });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(enriched[0].imageUrl).toBe('https://cdn.example.com/story-42.webp');
      expect(enriched[0].summary).toBe(
        'Persistent OpenGraph summary stored in SQLite article_meta table.'
      );

      // Hydrating fresh RSS articles from SQLite cache needs zero network calls
      const hydrated = applyCachedMetaToArticles([rawArticle], repo);
      expect(hydrated[0].imageUrl).toBe('https://cdn.example.com/story-42.webp');
      expect(hydrated[0].summary).toBe(
        'Persistent OpenGraph summary stored in SQLite article_meta table.'
      );

      // Enriching again with repo hits SQLite cache without calling fetch
      const secondRun = await enrichArticlesWithOpenGraph([rawArticle], { repo });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(secondRun[0].imageUrl).toBe('https://cdn.example.com/story-42.webp');
    } finally {
      repo.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
