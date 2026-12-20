import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { TtlCache } from '@/server/ttl-cache';
import { asArray, extractTextNode, fetchWithTimeout, safeIsoDate } from '@/server/xml-parser';
import { fetchHackerNewsArticles, normalizeHackerNewsItem } from '@/server/sources/hacker-news';
import { parseArxivXml } from '@/server/sources/arxiv';
import { parseQuantaRssXml } from '@/server/sources/quanta';
import {
  buildGoogleNewsSearchUrl,
  fetchDefaultKoreanTechArticles,
  parseGoogleNewsRssXml,
} from '@/server/sources/google-news';
import { GET as getDefaultFeeds } from '@/app/api/feeds/default/route';
import { GET as getSearchFeeds } from '@/app/api/feeds/search/route';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TtlCache', () => {
  it('stores values before expiry and evicts expired entries on get', () => {
    const cache = new TtlCache<string>(10);
    cache.set('k1', 'v1', 1000, 1000);

    expect(cache.get('k1', 1500)).toBe('v1');
    expect(cache.get('k1', 2000)).toBeUndefined();
    expect(cache.get('k1', 2001)).toBeUndefined();
  });

  it('bounds capacity and refreshes insertion order on existing key update', () => {
    const cache = new TtlCache<string>(2);
    cache.set('a', '1', 10_000, 100);
    cache.set('b', '2', 10_000, 100);
    // Refresh 'a' so 'b' becomes the oldest entry
    cache.set('a', '1-updated', 10_000, 200);
    cache.set('c', '3', 10_000, 300);

    expect(cache.get('b', 300)).toBeUndefined();
    expect(cache.get('a', 300)).toBe('1-updated');
    expect(cache.get('c', 300)).toBe('3');
  });

  it('deletes entries explicitly', () => {
    const cache = new TtlCache<number>(5);
    cache.set('x', 42, 5000, 0);
    expect(cache.delete('x')).toBe(true);
    expect(cache.get('x', 10)).toBeUndefined();
  });
});

describe('xml-parser helpers', () => {
  it('normalizes values to arrays and extracts text nodes safely', () => {
    expect(asArray(undefined)).toEqual([]);
    expect(asArray(null)).toEqual([]);
    expect(asArray('a')).toEqual(['a']);
    expect(asArray(['a', 'b'])).toEqual(['a', 'b']);

    expect(extractTextNode('  hello  ')).toBe('hello');
    expect(extractTextNode({ '#text': '  Quanta  ', '@_url': 'https://example.com' })).toBe(
      'Quanta'
    );
    expect(extractTextNode(123)).toBe('123');
    expect(extractTextNode(null)).toBe('');
  });

  it('parses valid dates to ISO and falls back on invalid date strings', () => {
    expect(safeIsoDate('2026-12-20T01:00:00Z')).toBe('2026-12-20T01:00:00.000Z');
    const fallback = safeIsoDate('not-a-real-date');
    expect(Number.isNaN(Date.parse(fallback))).toBe(false);
  });

  it('sends User-Agent, Accept, no-store cache, and AbortSignal timeout in fetchWithTimeout', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    await fetchWithTimeout('https://example.com/feed.xml', 4500);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect((init?.headers as Record<string, string>)['User-Agent']).toBe(
      'zNews/1.0 (+https://localhost)'
    );
    expect((init?.headers as Record<string, string>).Accept).toBeTruthy();
  });
});

describe('normalizeHackerNewsItem', () => {
  it('normalizes a valid story with an external URL', () => {
    const article = normalizeHackerNewsItem({
      id: 101,
      type: 'story',
      title: 'Rust &amp; WebAssembly in 2026',
      url: 'https://example.com/rust-wasm',
      time: 1766196000,
      score: 120,
      descendants: 45,
    });

    expect(article).not.toBeNull();
    expect(article?.title).toBe('Rust & WebAssembly in 2026');
    expect(article?.url).toBe('https://example.com/rust-wasm');
    expect(article?.category).toBe('tech');
    expect(article?.language).toBe('en');
    expect(article?.source).toBe('hn');
    expect(article?.sourceLabel).toBe('Hacker News');
    expect(article?.publishedAt).toBe(new Date(1766196000 * 1000).toISOString());
    expect(article?.keywords.length).toBeGreaterThan(0);
  });

  it('uses Hacker News discussion URL fallback for Ask HN without url', () => {
    const article = normalizeHackerNewsItem({
      id: 202,
      type: 'story',
      title: 'Ask HN: Best local LLM setup?',
      text: '<p>Looking for <b>practical</b> recommendations.</p>',
      time: 1766196000,
    });

    expect(article).not.toBeNull();
    expect(article?.url).toBe('https://news.ycombinator.com/item?id=202');
    expect(article?.summary).toBe('Looking for practical recommendations.');
  });

  it('skips deleted, dead, non-story, missing title, and unsafe URL items', () => {
    expect(
      normalizeHackerNewsItem({ id: 1, type: 'story', title: 'Deleted', deleted: true })
    ).toBeNull();
    expect(normalizeHackerNewsItem({ id: 2, type: 'story', title: 'Dead', dead: true })).toBeNull();
    expect(normalizeHackerNewsItem({ id: 3, type: 'comment', title: 'Comment' })).toBeNull();
    expect(normalizeHackerNewsItem({ id: 4, type: 'story', title: '   ' })).toBeNull();
    expect(
      normalizeHackerNewsItem({
        id: 5,
        type: 'story',
        title: 'Bad scheme',
        url: 'javascript:alert(1)',
      })
    ).toBeNull();
  });
});

describe('parseArxivXml', () => {
  const arxivFixture = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2612.00001v1</id>
    <published>2026-12-19T18:00:00Z</published>
    <title>New Bounds on Prime   Gaps &amp; Sieve Methods</title>
    <summary>We establish sharper &lt;em&gt;asymptotic&lt;/em&gt; estimates for prime gaps using ${'x'.repeat(350)}.</summary>
    <link rel="alternate" type="text/html" href="https://arxiv.org/abs/2612.00001v1" />
    <arxiv:primary_category term="math.NT" />
    <category term="math.NT" />
  </entry>
  <entry>
    <id>https://arxiv.org/abs/2612.00002v1</id>
    <published>2026-12-19T19:00:00Z</published>
    <title>Efficient Reasoning in Large Language Models</title>
    <summary>A compact reasoning benchmark for Transformer architectures.</summary>
    <arxiv:primary_category term="cs.AI" />
    <category term="cs.AI" />
  </entry>
  <entry>
    <id>javascript:alert(1)</id>
    <title>Invalid Entry</title>
    <summary>Should be ignored</summary>
    <arxiv:primary_category term="cs.AI" />
  </entry>
</feed>`;

  it('classifies math.* as math and cs.AI as science with clean summary', () => {
    const articles = parseArxivXml(arxivFixture);
    expect(articles).toHaveLength(2);

    const mathPaper = articles[0];
    expect(mathPaper.category).toBe('math');
    expect(mathPaper.source).toBe('arxiv');
    expect(mathPaper.sourceLabel).toBe('arXiv (math.NT)');
    expect(mathPaper.language).toBe('en');
    expect(mathPaper.url).toBe('https://arxiv.org/abs/2612.00001v1');
    expect(mathPaper.title).toBe('New Bounds on Prime Gaps & Sieve Methods');
    expect(mathPaper.summary.length).toBeLessThanOrEqual(320);

    const aiPaper = articles[1];
    expect(aiPaper.category).toBe('science');
    expect(aiPaper.sourceLabel).toBe('arXiv (cs.AI)');
    expect(aiPaper.url).toBe('https://arxiv.org/abs/2612.00002v1');
  });
});

describe('parseQuantaRssXml', () => {
  const quantaFixture = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Quanta Magazine</title>
    <item>
      <title>How Mathematicians Untangled Knots in Four Dimensions</title>
      <link>https://www.quantamagazine.org/knots-four-dimensions/</link>
      <pubDate>Thu, 18 Dec 2026 12:00:00 +0000</pubDate>
      <category>Mathematics</category>
      <category>Topology</category>
      <description><![CDATA[<p>A surprising topological invariant solves a decades-old puzzle. ${'q'.repeat(320)}</p>]]></description>
    </item>
    <item>
      <title>Deep-Sea Microbes Rewrite Nitrogen Cycles</title>
      <link>https://www.quantamagazine.org/deep-sea-microbes/</link>
      <pubDate>Wed, 17 Dec 2026 10:00:00 +0000</pubDate>
      <category>Biology</category>
      <description><![CDATA[<p>Researchers uncovered an unexpected metabolic pathway.</p>]]></description>
    </item>
  </channel>
</rss>`;

  it('strips HTML, caps description at 300 chars, and classifies math vs science', () => {
    const articles = parseQuantaRssXml(quantaFixture);
    expect(articles).toHaveLength(2);

    expect(articles[0].category).toBe('math');
    expect(articles[0].source).toBe('quanta');
    expect(articles[0].sourceLabel).toBe('Quanta Magazine');
    expect(articles[0].language).toBe('en');
    expect(articles[0].summary.length).toBeLessThanOrEqual(300);
    expect(articles[0].summary).not.toContain('<p>');

    expect(articles[1].category).toBe('science');
    expect(articles[1].summary).toBe('Researchers uncovered an unexpected metabolic pathway.');
  });

  it('extracts imageUrl from media:content, media:thumbnail, enclosure, or HTML img safely', () => {
    const mediaXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <item>
      <title>Media Content Article</title>
      <link>https://www.quantamagazine.org/media-1/</link>
      <description>Summary 1</description>
      <media:content url="https://www.quantamagazine.org/video.mp4" medium="video" type="video/mp4" />
      <media:content url="https://www.quantamagazine.org/hero-1.jpg" medium="image" type="image/jpeg" />
    </item>
    <item>
      <title>Media Thumbnail Article</title>
      <link>https://www.quantamagazine.org/media-2/</link>
      <description>Summary 2</description>
      <media:thumbnail url="https://www.quantamagazine.org/thumb-2.webp" />
    </item>
    <item>
      <title>Enclosure Image Article</title>
      <link>https://www.quantamagazine.org/media-3/</link>
      <description>Summary 3</description>
      <enclosure url="https://www.quantamagazine.org/enclosure-3.png" type="image/png" />
    </item>
    <item>
      <title>Content Encoded Img Article</title>
      <link>https://www.quantamagazine.org/media-4/</link>
      <description>Summary 4</description>
      <content:encoded><![CDATA[<img src="data:image/gif;base64,R0lGODlh" /><img src="https://www.quantamagazine.org/inline-4.jpg?w=800&amp;q=80" alt="Hero" />]]></content:encoded>
    </item>
    <item>
      <title>Unsafe Img Article</title>
      <link>https://www.quantamagazine.org/media-5/</link>
      <description><![CDATA[<img src="javascript:alert(1)" /><p>Clean text</p>]]></description>
    </item>
  </channel>
</rss>`;

    const articles = parseQuantaRssXml(mediaXml);
    expect(articles).toHaveLength(5);
    expect(articles[0].imageUrl).toBe('https://www.quantamagazine.org/hero-1.jpg');
    expect(articles[1].imageUrl).toBe('https://www.quantamagazine.org/thumb-2.webp');
    expect(articles[2].imageUrl).toBe('https://www.quantamagazine.org/enclosure-3.png');
    expect(articles[3].imageUrl).toBe('https://www.quantamagazine.org/inline-4.jpg?w=800&q=80');
    expect(articles[4].imageUrl).toBeUndefined();
  });
});

describe('Google News RSS adapter', () => {
  it('builds ko and en search URLs properly', () => {
    expect(buildGoogleNewsSearchUrl('양자 컴퓨팅', 'ko')).toBe(
      'https://news.google.com/rss/search?q=%EC%96%91%EC%9E%90%20%EC%BB%B4%ED%93%A8%ED%8C%85&hl=ko&gl=KR&ceid=KR:ko'
    );
    expect(buildGoogleNewsSearchUrl('AI agents', 'en')).toBe(
      'https://news.google.com/rss/search?q=AI%20agents&hl=en-US&gl=US&ceid=US:en'
    );
  });

  it('parses ko & en RSS, strips publisher suffix, rejects javascript URLs, and prepends originKeyword', () => {
    const koXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>차세대 차폐 기술 breakthrough 공개 - 전자신문</title>
      <link>https://news.google.com/rss/articles/ko-1</link>
      <pubDate>Fri, 19 Dec 2026 09:00:00 GMT</pubDate>
      <description><![CDATA[<a href="https://news.google.com/rss/articles/ko-1">차세대 차폐 기술 breakthrough 공개</a>&nbsp;&nbsp;<font color="#6f6f6f">전자신문</font>]]></description>
      <source url="https://etnews.com">전자신문</source>
    </item>
    <item>
      <title>Unsafe Article - BadSource</title>
      <link>javascript:alert(1)</link>
      <pubDate>Fri, 19 Dec 2026 09:00:00 GMT</pubDate>
      <description>bad</description>
    </item>
  </channel>
</rss>`;

    const koArticles = parseGoogleNewsRssXml(koXml, {
      lang: 'ko',
      category: 'personalized',
      originKeyword: '양자암호',
      limit: 10,
    });

    expect(koArticles).toHaveLength(1);
    expect(koArticles[0].title).toBe('차세대 차폐 기술 breakthrough 공개');
    expect(koArticles[0].source).toBe('google-news-ko');
    expect(koArticles[0].sourceLabel).toBe('전자신문');
    expect(koArticles[0].originKeyword).toBe('양자암호');
    expect(koArticles[0].summary).toBe("전자신문 · '양자암호' 관련 최신 기사");
    expect(koArticles[0].keywords[0]).toBe('양자암호');
    expect(koArticles[0].keywords.length).toBeLessThanOrEqual(6);

    const enXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Breakthrough in Lattice Cryptography - Wired</title>
      <link>https://news.google.com/rss/articles/en-1</link>
      <pubDate>Fri, 19 Dec 2026 10:00:00 GMT</pubDate>
      <description><![CDATA[<p>New post-quantum benchmarks show dramatic speedups.</p>]]></description>
    </item>
  </channel>
</rss>`;

    const enArticles = parseGoogleNewsRssXml(enXml, {
      lang: 'en',
      category: 'personalized',
      originKeyword: 'Quantum Security',
      limit: 10,
    });

    expect(enArticles).toHaveLength(1);
    expect(enArticles[0].title).toBe('Breakthrough in Lattice Cryptography');
    expect(enArticles[0].source).toBe('google-news-en');
    expect(enArticles[0].sourceLabel).toBe('Wired');
    expect(enArticles[0].summary).toBe('New post-quantum benchmarks show dramatic speedups.');
    expect(enArticles[0].keywords[0]).toBe('Quantum Security');
  });

  it('falls back to Korean tech search query when primary topic feed fails', async () => {
    const fallbackXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>반도체 설계 자동화 신기술 - 디지털타임스</title>
    <link>https://news.google.com/rss/articles/ko-fb-1</link>
    <pubDate>Fri, 19 Dec 2026 11:00:00 GMT</pubDate>
    <description>국산 AI 반도체 설계 기술이 공개됐다.</description>
  </item>
</channel></rss>`;

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('primary failed', { status: 500 }))
      .mockResolvedValueOnce(new Response(fallbackXml, { status: 200 }));

    const articles = await fetchDefaultKoreanTechArticles(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(articles).toHaveLength(1);
    expect(articles[0].category).toBe('tech');
    expect(articles[0].language).toBe('ko');
    expect(articles[0].originKeyword).toBeUndefined();
  });

  it('extracts RSS imageUrl from Google News items when media tags or img exist', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <item>
      <title>차세대 GPU 아키텍처 공개 - 지디넷코리아</title>
      <link>https://news.google.com/rss/articles/ko-img-1</link>
      <pubDate>Fri, 19 Dec 2026 12:00:00 GMT</pubDate>
      <media:thumbnail url="https://cdn.example.com/gpu-thumb.jpg" />
      <description><![CDATA[<p>새로운 GPU가 전력 효율을 2배 높였습니다.</p>]]></description>
    </item>
  </channel>
</rss>`;

    const articles = parseGoogleNewsRssXml(xml, {
      lang: 'ko',
      category: 'tech',
      limit: 5,
    });
    expect(articles).toHaveLength(1);
    expect(articles[0].imageUrl).toBe('https://cdn.example.com/gpu-thumb.jpg');
    expect(articles[0].summary).toBe('새로운 GPU가 전력 효율을 2배 높였습니다.');
  });
});

describe('fetchHackerNewsArticles OG enrichment', () => {
  it('enriches top external HN articles with og:image and og:description while keeping score/comments', async () => {
    const externalUrl = 'https://hn-og-source-test.example.com/article-99';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('hacker-news.firebaseio.com/v0/topstories.json')) {
        return new Response(JSON.stringify([9901]), { status: 200 });
      }
      if (url.includes('hacker-news.firebaseio.com/v0/item/9901.json')) {
        return new Response(
          JSON.stringify({
            id: 9901,
            type: 'story',
            title: 'Zero-Copy Parsers in Practice',
            url: externalUrl,
            time: 1766196000,
            score: 315,
            descendants: 72,
          }),
          { status: 200 }
        );
      }
      if (url === externalUrl) {
        return new Response(
          '<html><head><meta property="og:image" content="https://cdn.example.com/hn-9901.jpg"><meta property="og:description" content="Benchmarking zero-copy parser techniques across real production workloads."></head></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const articles = await fetchHackerNewsArticles(true);
    expect(articles).toHaveLength(1);
    expect(articles[0].imageUrl).toBe('https://cdn.example.com/hn-9901.jpg');
    expect(articles[0].summary).toBe(
      'Benchmarking zero-copy parser techniques across real production workloads. (315 points · 72 comments)'
    );
  });
});

describe('Route Handlers', () => {
  it('GET /api/feeds/search returns 400 for empty q, overly long q, or invalid lang', async () => {
    const emptyQ = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=%20%20&lang=ko')
    );
    expect(emptyQ.status).toBe(400);

    const longQ = await getSearchFeeds(
      new NextRequest(`http://localhost/api/feeds/search?q=${'a'.repeat(81)}&lang=en`)
    );
    expect(longQ.status).toBe(400);

    const invalidLang = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=ai&lang=fr')
    );
    expect(invalidLang.status).toBe(400);

    const missingLang = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=ai')
    );
    expect(missingLang.status).toBe(400);
  });

  it('GET /api/feeds/search returns 200 on success and 502 on upstream failure', async () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>AI Compiler Advances - TechCrunch</title>
    <link>https://news.google.com/rss/articles/tc-1</link>
    <pubDate>Fri, 19 Dec 2026 10:00:00 GMT</pubDate>
    <description>New compiler optimizations.</description>
    <source>TechCrunch</source>
  </item>
</channel></rss>`;

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(rssXml, { status: 200 }));

    const okRes = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=Compiler&lang=en&refresh=1')
    );
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.query).toBe('Compiler');
    expect(okBody.lang).toBe('en');
    expect(okBody.articles).toHaveLength(1);
    expect(okBody.fetchedAt).toBeTruthy();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('upstream error', { status: 503 })
    );
    const errRes = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=FailQuery&lang=en&refresh=1')
    );
    expect(errRes.status).toBe(502);
  });

  it('GET /api/feeds/default isolates partial source failures and returns healthy feeds', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('hacker-news.firebaseio.com/v0/topstories.json')) {
        return new Response(JSON.stringify([1001]), { status: 200 });
      }
      if (url.includes('hacker-news.firebaseio.com/v0/item/1001.json')) {
        return new Response(
          JSON.stringify({
            id: 1001,
            type: 'story',
            title: 'Mock HN Story',
            url: 'https://example.com/hn-1001',
            time: 1766196000,
          }),
          { status: 200 }
        );
      }
      if (url.includes('export.arxiv.org')) {
        return new Response('arXiv down', { status: 500 });
      }
      if (url.includes('quantamagazine.org')) {
        return new Response(
          `<rss version="2.0"><channel><item><title>Quanta Math</title><link>https://www.quantamagazine.org/m1/</link><category>Math</category><description>Desc</description></item></channel></rss>`,
          { status: 200 }
        );
      }
      if (url.includes('news.google.com')) {
        return new Response(
          `<rss version="2.0"><channel><item><title>국내 AI 동향 - ZDNet Korea</title><link>https://news.google.com/rss/articles/ko-default</link><description>요약</description></item></channel></rss>`,
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const res = await getDefaultFeeds(
      new NextRequest('http://localhost/api/feeds/default?refresh=1')
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sourceStatuses.hn).toEqual({ ok: true, count: 1 });
    expect(body.sourceStatuses.arxiv.ok).toBe(false);
    expect(body.sourceStatuses.arxiv.count).toBe(0);
    expect(body.sourceStatuses.quanta).toEqual({ ok: true, count: 1 });
    expect(body.sourceStatuses.googleNewsKo).toEqual({ ok: true, count: 1 });
    expect(body.sourceStatuses.googleNewsKoTop).toEqual({ ok: true, count: 1 });
    expect(body.sourceStatuses.googleNewsEnTop).toEqual({ ok: true, count: 1 });
    expect(body.articles).toHaveLength(5);
  });
});
