import { ApiError } from '@zebra/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { handleStateGet, handleStatePost } from '@/app/api/state/route';
import type { Article } from '@/domain/types';
import { SqliteNewsRepository } from '@/server/sqlite-repository';
import { AuthRequiredError, HttpNewsRepository } from './http-repository';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const sampleArticle: Article = {
  id: 'art_sync_1',
  title: '양자컴퓨터 오류 정정 혁신',
  summary: '요약',
  url: 'https://example.com/quantum',
  source: 'google-news-ko',
  sourceLabel: '전자신문',
  category: 'science',
  language: 'ko',
  publishedAt: '2026-12-20T00:00:00.000Z',
  keywords: ['양자컴퓨터'],
};

describe('HttpNewsRepository + /api/state end-to-end cross-device sync', () => {
  it('syncs phone writes and desktop reads through the same SQLite-backed /api/state endpoint', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'znews-http-sync-'));
    tempDirs.push(dir);
    const serverRepo = new SqliteNewsRepository(path.join(dir, 'znews.db'));
    const user = serverRepo.createUser({
      username: 'sync_user',
      email: 'sync@example.com',
      passwordHash: null,
    });
    const scopedRepo = serverRepo.forUser(user.id);

    const mockFetch: typeof fetch = async (_input, init) => {
      if (!init?.method || init.method === 'GET') {
        return handleStateGet(scopedRepo);
      }
      const parsed = JSON.parse(String(init.body ?? '{}')) as unknown;
      return handleStatePost(parsed, scopedRepo);
    };

    const phoneRepo = new HttpNewsRepository('/api/state', mockFetch);
    const desktopRepo = new HttpNewsRepository('/api/state', mockFetch);

    // Phone records a click, adds a conditional exclusion rule, and saves a bookmark
    expect(
      await phoneRepo.addEvent({
        id: 'phone-click-1',
        articleId: sampleArticle.id,
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: 1_797_750_000_000,
      })
    ).toBe(true);
    // Desktop clicking the exact same already-read article is rejected as a duplicate
    expect(
      await desktopRepo.addEvent({
        id: 'desktop-click-dup',
        articleId: sampleArticle.id,
        keywords: ['양자컴퓨터'],
        weight: 1.0,
        type: 'click',
        timestamp: 1_797_750_090_000,
      })
    ).toBe(false);
    await phoneRepo.addExclusionRule({
      id: 'ex-stock',
      targetKeyword: '양자컴퓨터',
      targetDisplayLabel: '양자컴퓨터',
      excludePhrase: '주가',
      createdAt: 1_797_750_001_000,
    });
    await phoneRepo.saveBookmark({
      articleId: sampleArticle.id,
      article: sampleArticle,
      bookmarkedAt: 1_797_750_002_000,
    });

    // Desktop fetches the server snapshot and immediately sees phone activity
    const desktopSnapshot = await desktopRepo.getStateSnapshot();
    expect(desktopSnapshot.events).toHaveLength(1);
    expect(desktopSnapshot.readArticleIds).toContain(sampleArticle.id);
    expect(desktopSnapshot.exclusionRules).toHaveLength(1);
    expect(desktopSnapshot.exclusionRules[0].excludePhrase).toBe('주가');
    expect(desktopSnapshot.bookmarks).toHaveLength(1);

    // Desktop renames keyword in /admin; phone sees the renamed keyword immediately
    await desktopRepo.renameKeyword('양자컴퓨터', 'Quantum Computing');
    const phoneSnapshot = await phoneRepo.getStateSnapshot();
    expect(phoneSnapshot.events[0].keywords).toEqual(['Quantum Computing']);
    expect(phoneSnapshot.exclusionRules[0].targetDisplayLabel).toBe('Quantum Computing');

    // Invalid payload returns 400
    const badRes = await handleStatePost({ action: 'unknownAction' }, scopedRepo);
    expect(badRes.status).toBe(400);

    // AuthRequiredError and HTTP errors interoperate with @zebra/core ApiError
    const unauthRepo = new HttpNewsRepository('/api/state', async () => {
      return new Response(JSON.stringify({ error: '관리자 로그인이 필요합니다.' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });
    await expect(unauthRepo.clearEvents()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AuthRequiredError && ApiError.isApiError(err) && err.status === 401
    );

    const serverErrRepo = new HttpNewsRepository('/api/state', async () => {
      return new Response(JSON.stringify({ error: 'Database locked' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    });
    await expect(serverErrRepo.getStateSnapshot()).rejects.toSatisfy(
      (err: unknown) =>
        ApiError.isApiError(err) && err.status === 503 && err.message === 'Database locked'
    );

    serverRepo.close();
  });
});
