import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as readerRoute } from '@/app/api/articles/reader/route';
import { extractArticleReaderContent } from '@/server/article-reader';
import { hashSessionToken, SESSION_COOKIE_NAME, SESSION_MAX_AGE_MS } from '@/server/auth';
import { getServerRepository, resetServerRepositoryForTests } from '@/server/sqlite-repository';

const originalDbPath = process.env.ZNEWS_DB_PATH;
let tempDir: string | null = null;

function createAuthCookieHeader(): string {
  resetServerRepositoryForTests();
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-reader-test-'));
  process.env.ZNEWS_DB_PATH = path.join(tempDir, 'test.db');
  const repo = getServerRepository();
  const user = repo.createUser({
    username: 'reader_test',
    email: 'reader_test@example.com',
    passwordHash: null,
  });
  const token = 'reader-test-session-token-123456';
  repo.createSession(user.id, hashSessionToken(token), Date.now(), SESSION_MAX_AGE_MS);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetServerRepositoryForTests();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  if (originalDbPath === undefined) delete process.env.ZNEWS_DB_PATH;
  else process.env.ZNEWS_DB_PATH = originalDbPath;
});

describe('extractArticleReaderContent', () => {
  it('extracts clean Korean article paragraphs and strips scripts, navs, and copyright boilerplate', () => {
    const html = `<!doctype html>
<html lang="ko">
  <head>
    <meta property="og:image" content="https://cdn.example.com/hero.jpg" />
    <script>alert('xss')</script>
  </head>
  <body>
    <nav><a href="/">홈</a><a href="/tech">테크</a></nav>
    <article>
      <h1>차세대 반도체 공정 혁신 발표</h1>
      <p>국내 연구진이 기존 대비 전력 소모를 40% 줄인 차세대 반도체 패키징 공정을 세계 최초로 공개했다.</p>
      <p>이번 기술은 고대역폭 메모리와 AI 가속기 사이의 데이터 전송 병목을 크게 완화하는 것이 핵심이다.</p>
      <p>무단 전재 및 재배포 금지. Copyright © Example News.</p>
    </article>
    <footer>구독 신청 및 기사 제보 안내</footer>
  </body>
</html>`;

    const extracted = extractArticleReaderContent(
      html,
      'https://news.example.com/story/1',
      '차세대 반도체 공정 혁신 발표'
    );

    expect(extracted.fallbackOnly).toBe(false);
    expect(extracted.imageUrl).toBe('https://cdn.example.com/hero.jpg');
    expect(extracted.paragraphs).toHaveLength(2);
    expect(extracted.paragraphs[0]).toContain('전력 소모를 40% 줄인');
    expect(extracted.paragraphs[1]).toContain('고대역폭 메모리');
    expect(extracted.paragraphs.join(' ')).not.toContain('alert');
    expect(extracted.paragraphs.join(' ')).not.toContain('무단 전재');
  });

  it('extracts JSON-LD articleBody and author when HTML body paragraphs are sparse', () => {
    const html = `<html>
  <head>
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "NewsArticle",
        "author": { "@type": "Person", "name": "김기자" },
        "articleBody": "첫 번째 본문 문단입니다. 인공지능 모델의 경량화 연구가 모바일 온디바이스 환경에서 빠르게 확산하고 있습니다.\\n\\n두 번째 본문 문단입니다. 오프라인 환경에서도 안정적으로 추론을 수행할 수 있는 구조가 주목받고 있습니다."
      }
    </script>
  </head>
  <body><div>짧은 텍스트</div></body>
</html>`;

    const extracted = extractArticleReaderContent(html, 'https://news.example.com/story/2');

    expect(extracted.fallbackOnly).toBe(false);
    expect(extracted.byline).toBe('김기자');
    expect(extracted.paragraphs).toHaveLength(2);
    expect(extracted.paragraphs[0]).toContain('온디바이스 환경');
  });

  it('splits Korean <br><br> article bodies cleanly', () => {
    const html = `<html><body>
      <div id="dic_area">
        중국 산시성 시안의 첨단 산업단지가 올해 대규모 설비 투자를 유치하며 지역 경제 성장을 견인하고 있다.<br><br>
        현지 관계자들은 내년 상반기까지 추가 연구개발 센터와 물류 인프라가 완공될 예정이라고 밝혔다.
      </div>
    </body></html>`;

    const extracted = extractArticleReaderContent(html, 'https://news.example.com/story/3');
    expect(extracted.fallbackOnly).toBe(false);
    expect(extracted.paragraphs).toHaveLength(2);
    expect(extracted.paragraphs[0]).toContain('시안의 첨단 산업단지');
  });
});

describe('POST /api/articles/reader', () => {
  it('returns 400 on invalid body and extracts readable paragraphs for public URLs while falling back on private URLs', async () => {
    const cookie = createAuthCookieHeader();
    const badRes = await readerRoute(
      new NextRequest('http://localhost/api/articles/reader', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ articles: [] }),
      })
    );
    expect(badRes.status).toBe(400);

    const publicUrl = 'https://reader-route-test.example.com/article-1';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === publicUrl) {
        return new Response(
          `<html><body><article><p>오프라인 리더 테스트용 첫 번째 기사 본문 문단입니다. 충분한 길이의 내용으로 추출됩니다.</p><p>두 번째 문단도 깔끔하게 플레인 텍스트로 추출되어 저장됩니다.</p></article></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const okRes = await readerRoute(
      new NextRequest('http://localhost/api/articles/reader', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({
          articles: [
            {
              id: 'reader_test_pub_1',
              url: publicUrl,
              title: '오프라인 테스트 기사',
              summary: '요약 텍스트',
            },
            {
              id: 'reader_test_priv_1',
              url: 'http://127.0.0.1:9999/secret',
              title: '차단될 내부 주소',
              summary: '대체 요약 문장입니다.',
            },
          ],
        }),
      })
    );

    expect(okRes.status).toBe(200);
    const data = await okRes.json();
    expect(data.contents.reader_test_pub_1.fallbackOnly).toBe(false);
    expect(data.contents.reader_test_pub_1.paragraphs).toHaveLength(2);

    expect(data.contents.reader_test_priv_1.fallbackOnly).toBe(true);
    expect(data.contents.reader_test_priv_1.paragraphs).toEqual(['대체 요약 문장입니다.']);
  });
});
