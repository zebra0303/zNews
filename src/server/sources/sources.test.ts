import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { hashSessionToken, SESSION_COOKIE_NAME, SESSION_MAX_AGE_MS } from '@/server/auth';
import { getServerRepository, resetServerRepositoryForTests } from '@/server/sqlite-repository';
import { TtlCache } from '@/server/ttl-cache';
import { asArray, extractTextNode, fetchWithTimeout, safeIsoDate } from '@/server/xml-parser';
import { fetchHackerNewsArticles, normalizeHackerNewsItem } from '@/server/sources/hacker-news';
import { parseArxivXml } from '@/server/sources/arxiv';
import {
  GLOBAL_DIRECT_RSS_FEEDS,
  KOREAN_DIRECT_RSS_FEEDS,
  parseDirectRssXml,
} from '@/server/sources/direct-rss';
import { parseQuantaRssXml } from '@/server/sources/quanta';
import {
  buildGoogleNewsSearchUrl,
  fetchDefaultKoreanTechArticles,
  parseGoogleNewsRssXml,
} from '@/server/sources/google-news';
import { inferKoreanPublisherLabel, parseNaverNewsJson } from '@/server/sources/naver-news';
import { POST as enrichArticlesRoute } from '@/app/api/articles/enrich/route';
import { GET as getDefaultFeeds } from '@/app/api/feeds/default/route';
import { GET as getSearchFeeds } from '@/app/api/feeds/search/route';

const originalSourcesDbPath = process.env.ZNEWS_DB_PATH;
let sourcesTempDir: string | null = null;

function createSourcesAuthCookie(): string {
  resetServerRepositoryForTests();
  if (!sourcesTempDir) {
    sourcesTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-sources-test-'));
  }
  process.env.ZNEWS_DB_PATH = path.join(sourcesTempDir, 'test.db');
  const repo = getServerRepository();
  const user = repo.createUser({
    username: 'sources_test',
    email: 'sources_test@example.com',
    passwordHash: null,
  });
  const token = 'sources-test-session-token-123456';
  repo.createSession(user.id, hashSessionToken(token), Date.now(), SESSION_MAX_AGE_MS);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetServerRepositoryForTests();
  if (sourcesTempDir) {
    fs.rmSync(sourcesTempDir, { recursive: true, force: true });
    sourcesTempDir = null;
  }
  if (originalSourcesDbPath === undefined) delete process.env.ZNEWS_DB_PATH;
  else process.env.ZNEWS_DB_PATH = originalSourcesDbPath;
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

  it('strips WordPress trailer boilerplate and leaves summary empty instead of repeating title', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>Why Does Nature Rhyme?</title>
    <link>https://www.quantamagazine.org/why-does-nature-rhyme/</link>
    <category>Physics</category>
    <description><![CDATA[Equations from disparate parts of physics resemble each other. <p>The post <a href="https://www.quantamagazine.org/why-does-nature-rhyme/">Why Does Nature Rhyme?</a> first appeared on <a href="https://www.quantamagazine.org">Quanta Magazine</a></p>]]></description>
  </item>
  <item>
    <title>Title Only Article</title>
    <link>https://www.quantamagazine.org/title-only/</link>
    <category>Mathematics</category>
    <description><![CDATA[Title Only Article]]></description>
  </item>
</channel></rss>`;

    const articles = parseQuantaRssXml(xml);
    expect(articles).toHaveLength(2);
    expect(articles[0].summary).toBe(
      'Equations from disparate parts of physics resemble each other.'
    );
    expect(articles[1].summary).toBe('');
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
    expect(koArticles[0].summary).toBe('');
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

  it('strips self-title from Google News <ol><li> cluster descriptions and formats related coverage concisely', () => {
    const clusterXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>차세대 배터리 전고체 양산 돌입 - 연합뉴스</title>
    <link>https://news.google.com/rss/articles/cluster-1</link>
    <pubDate>Mon, 21 Dec 2026 08:30:00 GMT</pubDate>
    <description><![CDATA[<ol><li><a href="https://news.google.com/rss/articles/cluster-1">차세대 배터리 전고체 양산 돌입</a>&nbsp;<font>연합뉴스</font></li><li><a href="https://news.google.com/rss/articles/cluster-2">글로벌 전기차 업체들 전고체 도입 경쟁 가속</a>&nbsp;<font>매일경제</font></li><li><a href="https://news.google.com/rss/articles/cluster-3">국내 소재 기업 수혜 전망</a>&nbsp;<font>한국경제</font></li></ol>]]></description>
    <source>연합뉴스</source>
  </item>
</channel></rss>`;

    const articles = parseGoogleNewsRssXml(clusterXml, {
      lang: 'ko',
      category: 'general',
      limit: 5,
    });
    expect(articles).toHaveLength(1);
    expect(articles[0].summary).toBe(
      '관련 보도: 글로벌 전기차 업체들 전고체 도입 경쟁 가속 (매일경제) 외 관련 보도 1건'
    );
    expect(articles[0].summary).not.toContain('차세대 배터리 전고체 양산 돌입');
  });
});

describe('Direct official RSS feeds', () => {
  it('parses Korean RSS 2.0 feeds with dateline cleanup and media:content thumbnails', () => {
    const ynaSpec = KOREAN_DIRECT_RSS_FEEDS.find((f) => f.id === 'yna-all')!;
    const ynaXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <item>
      <title><![CDATA[국산 AI 가속기 차세대 모델 공개]]></title>
      <link>https://www.yna.co.kr/view/AKR202612210001</link>
      <pubDate>Mon, 21 Dec 2026 19:16:49 +0900</pubDate>
      <description><![CDATA[(서울=연합뉴스) 김철수 기자 = 국내 반도체 기업이 전력 효율을 2배 높인 AI 가속기를 발표했다.]]></description>
      <media:content url="https://img.yna.co.kr/photo/ai-chip.jpeg" type="image/jpeg" />
    </item>
  </channel>
</rss>`;

    const articles = parseDirectRssXml(ynaXml, ynaSpec);
    expect(articles).toHaveLength(1);
    expect(articles[0].source).toBe('korean-rss');
    expect(articles[0].sourceLabel).toBe('연합뉴스');
    expect(articles[0].imageUrl).toBe('https://img.yna.co.kr/photo/ai-chip.jpeg');
    expect(articles[0].summary).toBe(
      '국내 반도체 기업이 전력 효율을 2배 높인 AI 가속기를 발표했다.'
    );
  });

  it('parses Atom feeds (GeekNews / The Verge) extracting alternate link, summary, and inline images', () => {
    const vergeSpec = GLOBAL_DIRECT_RSS_FEEDS.find((f) => f.id === 'the-verge')!;
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Next-Gen Display Tech Arrives</title>
    <link rel="alternate" type="text/html" href="https://www.theverge.com/tech/display-2026" />
    <published>2026-12-21T07:00:00Z</published>
    <summary type="html"><![CDATA[MicroLED panels reach mainstream laptops with lower power draw.]]></summary>
    <content type="html"><![CDATA[<figure><img alt="Panel" src="https://cdn.theverge.com/microled.jpg" /></figure>]]></content>
  </entry>
</feed>`;

    const articles = parseDirectRssXml(atomXml, vergeSpec);
    expect(articles).toHaveLength(1);
    expect(articles[0].source).toBe('global-rss');
    expect(articles[0].url).toBe('https://www.theverge.com/tech/display-2026');
    expect(articles[0].imageUrl).toBe('https://cdn.theverge.com/microled.jpg');
    expect(articles[0].summary).toBe(
      'MicroLED panels reach mainstream laptops with lower power draw.'
    );
  });
});

describe('Naver News Search API adapter', () => {
  it('prefers originallink, infers Korean publisher name, strips <b> tags, and suppresses title-duplicate summaries', () => {
    const articles = parseNaverNewsJson(
      {
        items: [
          {
            title: '<b>인공지능</b> 반도체 신공정 공개',
            originallink: 'https://www.etnews.com/202612210001',
            link: 'https://n.news.naver.com/mnews/article/030/0001',
            description: '국내 기업이 차세대 <b>인공지능</b> 가속기 생산에 돌입했다.',
            pubDate: 'Mon, 21 Dec 2026 11:00:00 +0900',
          },
          {
            title: '제목과 같은 요약 테스트',
            originallink: 'https://www.yna.co.kr/view/AKR123',
            description: '제목과 같은 요약 테스트',
            pubDate: 'Mon, 21 Dec 2026 10:00:00 +0900',
          },
        ],
      },
      { originKeyword: '인공지능' }
    );

    expect(articles).toHaveLength(2);
    expect(articles[0].url).toBe('https://www.etnews.com/202612210001');
    expect(articles[0].source).toBe('naver-news');
    expect(articles[0].sourceLabel).toBe('전자신문');
    expect(articles[0].title).toBe('인공지능 반도체 신공정 공개');
    expect(articles[0].summary).toBe('국내 기업이 차세대 인공지능 가속기 생산에 돌입했다.');
    expect(articles[0].originKeyword).toBe('인공지능');
    expect(articles[0].keywords).toContain('인공지능');

    expect(articles[1].sourceLabel).toBe('연합뉴스');
    expect(articles[1].summary).toBe('');
    expect(inferKoreanPublisherLabel('https://www.hankyung.com/article/1')).toBe('한국경제');
  });
});

describe('POST /api/articles/enrich', () => {
  it('enriches eligible articles and returns only improved fields while skipping excluded hosts', async () => {
    const externalUrl = 'https://enrich-route-test.example.com/news-1';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === externalUrl) {
        return new Response(
          '<html><head><meta property="og:image" content="https://cdn.example.com/news-1.jpg"><meta property="og:description" content="Enriched summary directly from publisher OpenGraph metadata."></head></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const req = new NextRequest('http://localhost/api/articles/enrich', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: createSourcesAuthCookie() },
      body: JSON.stringify({
        articles: [
          {
            id: 'art_enrich_route_1',
            url: externalUrl,
            title: 'Publisher Story',
            summary: '',
            source: 'korean-rss',
            sourceLabel: '전자신문',
          },
          {
            id: 'art_gnews_skip',
            url: 'https://news.google.com/rss/articles/skip',
            title: 'Google Wrapper',
            summary: '',
            source: 'google-news-ko',
          },
        ],
      }),
    });

    const res = await enrichArticlesRoute(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.enriched.art_enrich_route_1).toEqual({
      imageUrl: 'https://cdn.example.com/news-1.jpg',
      summary: 'Enriched summary directly from publisher OpenGraph metadata.',
    });
    expect(data.enriched.art_gnews_skip).toBeUndefined();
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
    const cookie = createSourcesAuthCookie();
    const emptyQ = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=%20%20&lang=ko', {
        headers: { cookie },
      })
    );
    expect(emptyQ.status).toBe(400);

    const longQ = await getSearchFeeds(
      new NextRequest(`http://localhost/api/feeds/search?q=${'a'.repeat(161)}&lang=en`, {
        headers: { cookie },
      })
    );
    expect(longQ.status).toBe(400);

    const invalidExpr = await getSearchFeeds(
      new NextRequest(
        `http://localhost/api/feeds/search?q=${encodeURIComponent('-채서안')}&lang=ko`,
        { headers: { cookie } }
      )
    );
    expect(invalidExpr.status).toBe(400);

    const invalidLang = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=ai&lang=fr', {
        headers: { cookie },
      })
    );
    expect(invalidLang.status).toBe(400);

    const missingLang = await getSearchFeeds(
      new NextRequest('http://localhost/api/feeds/search?q=ai', {
        headers: { cookie },
      })
    );
    expect(missingLang.status).toBe(400);
  });

  it('GET /api/feeds/search returns 200 on success and 502 on upstream failure', async () => {
    const cookie = createSourcesAuthCookie();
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
      new NextRequest('http://localhost/api/feeds/search?q=Compiler&lang=en&refresh=1', {
        headers: { cookie },
      })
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
      new NextRequest('http://localhost/api/feeds/search?q=FailQuery&lang=en&refresh=1', {
        headers: { cookie },
      })
    );
    expect(errRes.status).toBe(502);
  });

  it('GET /api/feeds/search translates boolean expressions for Google News and strictly post-filters exclusions', async () => {
    const prevId = process.env.NAVER_CLIENT_ID;
    const prevSecret = process.env.NAVER_CLIENT_SECRET;
    delete process.env.NAVER_CLIENT_ID;
    delete process.env.NAVER_CLIENT_SECRET;

    try {
      const requestedUrls: string[] = [];
      const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>중국 시안 반도체 공장 증설 착수 - 전자신문</title>
    <link>https://news.google.com/rss/articles/xian-ok</link>
    <pubDate>Fri, 19 Dec 2026 12:00:00 GMT</pubDate>
    <description>중국 산시성 시안 현지 라인이 확대된다.</description>
    <source>전자신문</source>
  </item>
  <item>
    <title>배우 채서안 중국 시안 화보 공개 - 연예뉴스</title>
    <link>https://news.google.com/rss/articles/xian-excluded</link>
    <pubDate>Fri, 19 Dec 2026 13:00:00 GMT</pubDate>
    <description>배우 채서안이 중국 시안에서 촬영을 마쳤다.</description>
    <source>연예뉴스</source>
  </item>
  <item>
    <title>서울시 디자인 시안 공모전 안내 - 매일경제</title>
    <link>https://news.google.com/rss/articles/xian-no-china</link>
    <pubDate>Fri, 19 Dec 2026 14:00:00 GMT</pubDate>
    <description>시민 대상 공모전을 개최한다.</description>
    <source>매일경제</source>
  </item>
</channel></rss>`;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requestedUrls.push(url);
        return new Response(rssXml, { status: 200 });
      });

      const expr = '(시안|서안)&중국 -채서안';
      const res = await getSearchFeeds(
        new NextRequest(
          `http://localhost/api/feeds/search?q=${encodeURIComponent(expr)}&lang=ko&refresh=1`,
          { headers: { cookie: createSourcesAuthCookie() } }
        )
      );
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(requestedUrls).toHaveLength(1);
      expect(decodeURIComponent(requestedUrls[0])).toContain('(시안 OR 서안) 중국 -채서안');
      expect(body.articles).toHaveLength(1);
      expect(body.articles[0].title).toBe('중국 시안 반도체 공장 증설 착수');
      expect(body.articles[0].originKeyword).toBe(expr);
      expect(body.articles[0].keywords).not.toContain(expr);
    } finally {
      if (prevId !== undefined) process.env.NAVER_CLIENT_ID = prevId;
      if (prevSecret !== undefined) process.env.NAVER_CLIENT_SECRET = prevSecret;
    }
  });

  it('GET /api/feeds/search expands OR branches for Naver News API and filters results against full AST', async () => {
    const prevId = process.env.NAVER_CLIENT_ID;
    const prevSecret = process.env.NAVER_CLIENT_SECRET;
    process.env.NAVER_CLIENT_ID = 'test-naver-id';
    process.env.NAVER_CLIENT_SECRET = 'test-naver-secret';

    try {
      const naverQueries: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
        );
        if (url.hostname === 'openapi.naver.com') {
          const q = url.searchParams.get('query') ?? '';
          naverQueries.push(q);
          if (q === '시안 중국') {
            return new Response(
              JSON.stringify({
                items: [
                  {
                    title: '중국 시안 고속철 신규 개통',
                    originallink: 'https://www.yna.co.kr/view/xian-1',
                    description: '중국 시안 교통망 확충 소식',
                    pubDate: 'Fri, 19 Dec 2026 12:00:00 +0900',
                  },
                  {
                    title: '채서안 중국 시안 인터뷰',
                    originallink: 'https://www.yna.co.kr/view/chae-1',
                    description: '배우 채서안이 중국 시안에서 인터뷰했다.',
                    pubDate: 'Fri, 19 Dec 2026 13:00:00 +0900',
                  },
                ],
              }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              items: [
                {
                  title: '중국 서안 병마용 특별전 개막',
                  originallink: 'https://www.mk.co.kr/news/seoan-1',
                  description: '중국 서안 유물 전시회 개막',
                  pubDate: 'Fri, 19 Dec 2026 11:00:00 +0900',
                },
              ],
            }),
            { status: 200 }
          );
        }
        // Google supplement returns empty RSS
        return new Response('<rss version="2.0"><channel></channel></rss>', { status: 200 });
      });

      const expr = '(시안|서안)&중국 -채서안';
      const res = await getSearchFeeds(
        new NextRequest(
          `http://localhost/api/feeds/search?q=${encodeURIComponent(expr)}&lang=ko&refresh=1`,
          { headers: { cookie: createSourcesAuthCookie() } }
        )
      );
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(naverQueries).toEqual(['시안 중국', '서안 중국']);
      expect(body.articles.map((a: { title: string }) => a.title)).toEqual([
        '중국 시안 고속철 신규 개통',
        '중국 서안 병마용 특별전 개막',
      ]);
    } finally {
      if (prevId !== undefined) process.env.NAVER_CLIENT_ID = prevId;
      else delete process.env.NAVER_CLIENT_ID;
      if (prevSecret !== undefined) process.env.NAVER_CLIENT_SECRET = prevSecret;
      else delete process.env.NAVER_CLIENT_SECRET;
    }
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
      new NextRequest('http://localhost/api/feeds/default?refresh=1', {
        headers: { cookie: createSourcesAuthCookie() },
      })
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

  it('configures balanced direct RSS feeds covering all major news categories', () => {
    const allFeeds = [...KOREAN_DIRECT_RSS_FEEDS, ...GLOBAL_DIRECT_RSS_FEEDS];
    const categories = new Set(allFeeds.map((feed) => feed.category));
    expect(categories).toEqual(
      new Set(['general', 'economy', 'world', 'tech', 'science', 'culture', 'sports'])
    );
  });
});
