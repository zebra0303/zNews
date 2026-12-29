import { NextResponse, type NextRequest } from 'next/server';
import type {
  BookmarkedArticle,
  ExclusionRule,
  InteractionEvent,
  InteractionType,
  KeywordRule,
  UserSettings,
} from '@/domain/types';
import type { NewsRepository, NewsStateSnapshot } from '@/repositories/types';
import { applySlidingSessionIfNeeded, requireAuthenticatedRequest } from '@/server/auth';
import { getServerRepository } from '@/server/sqlite-repository';

export const dynamic = 'force-dynamic';

const VALID_INTERACTION_TYPES = new Set<InteractionType>([
  'click',
  'bookmark',
  'like',
  'manual_boost',
  'dislike',
]);

type StateMutationRequest =
  | { action: 'addEvent'; event: InteractionEvent }
  | { action: 'updateEventKeywords'; eventId: string; keywords: string[] }
  | { action: 'removeEventsByArticleAndType'; articleId: string; type: InteractionType }
  | { action: 'clearEvents' }
  | { action: 'renameKeyword'; oldKeyword: string; newDisplayLabel: string }
  | { action: 'deleteKeyword'; keyword: string }
  | { action: 'saveBookmark'; bookmark: BookmarkedArticle }
  | { action: 'removeBookmark'; articleId: string }
  | { action: 'upsertKeywordRule'; rule: KeywordRule }
  | { action: 'deleteKeywordRule'; keyword: string }
  | { action: 'addExclusionRule'; rule: ExclusionRule }
  | { action: 'deleteExclusionRule'; id: string }
  | { action: 'addDismissedArticleId'; articleId: string }
  | { action: 'clearDismissedArticleIds' }
  | { action: 'saveSettings'; settings: UserSettings }
  | { action: 'importSnapshot'; snapshot: NewsStateSnapshot };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function handleStateGet(repo: NewsRepository) {
  if (typeof repo.getStateSnapshot !== 'function') {
    throw new Error('Repository does not support getStateSnapshot.');
  }
  const snapshot = await repo.getStateSnapshot();
  return NextResponse.json(snapshot, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function handleStatePost(body: unknown, repo: NewsRepository) {
  if (!isRecord(body) || typeof body.action !== 'string') {
    return NextResponse.json({ error: 'Invalid mutation payload.' }, { status: 400 });
  }

  const req = body as unknown as StateMutationRequest;

  switch (req.action) {
    case 'addEvent': {
      const ev = req.event;
      if (
        !isRecord(ev) ||
        typeof ev.id !== 'string' ||
        typeof ev.articleId !== 'string' ||
        !Array.isArray(ev.keywords) ||
        typeof ev.weight !== 'number' ||
        !Number.isFinite(ev.weight) ||
        !VALID_INTERACTION_TYPES.has(ev.type) ||
        typeof ev.timestamp !== 'number' ||
        !Number.isFinite(ev.timestamp)
      ) {
        return NextResponse.json({ error: 'Invalid event payload.' }, { status: 400 });
      }
      const inserted = await repo.addEvent(ev);
      return NextResponse.json({ ok: true, duplicate: inserted === false });
    }

    case 'updateEventKeywords': {
      if (
        typeof req.eventId !== 'string' ||
        !Array.isArray(req.keywords) ||
        req.keywords.some((k) => typeof k !== 'string')
      ) {
        return NextResponse.json(
          { error: 'Invalid updateEventKeywords payload.' },
          { status: 400 }
        );
      }
      await repo.updateEventKeywords?.(req.eventId, req.keywords);
      return NextResponse.json({ ok: true });
    }

    case 'removeEventsByArticleAndType': {
      if (typeof req.articleId !== 'string' || !VALID_INTERACTION_TYPES.has(req.type)) {
        return NextResponse.json({ error: 'Invalid removeEvents payload.' }, { status: 400 });
      }
      await repo.removeEventsByArticleAndType(req.articleId, req.type);
      return NextResponse.json({ ok: true });
    }

    case 'clearEvents': {
      await repo.clearEvents();
      return NextResponse.json({ ok: true });
    }

    case 'renameKeyword': {
      if (typeof req.oldKeyword !== 'string' || typeof req.newDisplayLabel !== 'string') {
        return NextResponse.json({ error: 'Invalid renameKeyword payload.' }, { status: 400 });
      }
      await repo.renameKeyword(req.oldKeyword, req.newDisplayLabel);
      return NextResponse.json({ ok: true });
    }

    case 'deleteKeyword': {
      if (typeof req.keyword !== 'string') {
        return NextResponse.json({ error: 'Invalid deleteKeyword payload.' }, { status: 400 });
      }
      await repo.deleteKeyword(req.keyword);
      return NextResponse.json({ ok: true });
    }

    case 'saveBookmark': {
      const bm = req.bookmark;
      if (
        !isRecord(bm) ||
        typeof bm.articleId !== 'string' ||
        !isRecord(bm.article) ||
        typeof bm.bookmarkedAt !== 'number'
      ) {
        return NextResponse.json({ error: 'Invalid bookmark payload.' }, { status: 400 });
      }
      await repo.saveBookmark(bm);
      return NextResponse.json({ ok: true });
    }

    case 'removeBookmark': {
      if (typeof req.articleId !== 'string') {
        return NextResponse.json({ error: 'Invalid removeBookmark payload.' }, { status: 400 });
      }
      await repo.removeBookmark(req.articleId);
      return NextResponse.json({ ok: true });
    }

    case 'upsertKeywordRule': {
      const rule = req.rule;
      if (
        !isRecord(rule) ||
        typeof rule.keyword !== 'string' ||
        typeof rule.displayLabel !== 'string' ||
        (rule.status !== 'pinned' && rule.status !== 'muted') ||
        typeof rule.updatedAt !== 'number'
      ) {
        return NextResponse.json({ error: 'Invalid keyword rule payload.' }, { status: 400 });
      }
      await repo.upsertKeywordRule(rule);
      return NextResponse.json({ ok: true });
    }

    case 'deleteKeywordRule': {
      if (typeof req.keyword !== 'string') {
        return NextResponse.json({ error: 'Invalid deleteKeywordRule payload.' }, { status: 400 });
      }
      await repo.deleteKeywordRule(req.keyword);
      return NextResponse.json({ ok: true });
    }

    case 'addExclusionRule': {
      const rule = req.rule;
      if (
        !isRecord(rule) ||
        typeof rule.id !== 'string' ||
        typeof rule.excludePhrase !== 'string' ||
        typeof rule.createdAt !== 'number'
      ) {
        return NextResponse.json({ error: 'Invalid exclusion rule payload.' }, { status: 400 });
      }
      await repo.addExclusionRule(rule);
      return NextResponse.json({ ok: true });
    }

    case 'deleteExclusionRule': {
      if (typeof req.id !== 'string') {
        return NextResponse.json(
          { error: 'Invalid deleteExclusionRule payload.' },
          { status: 400 }
        );
      }
      await repo.deleteExclusionRule(req.id);
      return NextResponse.json({ ok: true });
    }

    case 'addDismissedArticleId': {
      if (typeof req.articleId !== 'string') {
        return NextResponse.json({ error: 'Invalid dismissed article payload.' }, { status: 400 });
      }
      await repo.addDismissedArticleId(req.articleId);
      return NextResponse.json({ ok: true });
    }

    case 'clearDismissedArticleIds': {
      await repo.clearDismissedArticleIds();
      return NextResponse.json({ ok: true });
    }

    case 'saveSettings': {
      const settings = req.settings;
      if (!isRecord(settings) || typeof settings.halfLifeDays !== 'number') {
        return NextResponse.json({ error: 'Invalid settings payload.' }, { status: 400 });
      }
      await repo.saveSettings(settings);
      return NextResponse.json({ ok: true });
    }

    case 'importSnapshot': {
      const snap = req.snapshot;
      if (
        !isRecord(snap) ||
        !Array.isArray(snap.events) ||
        !Array.isArray(snap.bookmarks) ||
        !Array.isArray(snap.rules) ||
        !Array.isArray(snap.exclusionRules) ||
        !Array.isArray(snap.dismissedArticleIds) ||
        !isRecord(snap.settings)
      ) {
        return NextResponse.json({ error: 'Invalid snapshot payload.' }, { status: 400 });
      }
      if (typeof repo.importSnapshot === 'function') {
        await repo.importSnapshot({
          ...snap,
          readArticleIds: Array.isArray(snap.readArticleIds) ? snap.readArticleIds : [],
        });
      }
      return NextResponse.json({ ok: true });
    }

    default:
      return NextResponse.json({ error: 'Unknown state mutation action.' }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  try {
    const repo = getServerRepository();
    const response = await handleStateGet(repo.forUser(authResult.auth.user.id));
    return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load state.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const authResult = requireAuthenticatedRequest(request);
  if (!authResult.ok) return authResult.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  try {
    const repo = getServerRepository();
    const response = await handleStatePost(body, repo.forUser(authResult.auth.user.id));
    return applySlidingSessionIfNeeded(request, response, authResult.auth, repo);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to persist state.' },
      { status: 500 }
    );
  }
}
