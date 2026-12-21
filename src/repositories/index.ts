import { HttpNewsRepository } from './http-repository';
import { IndexedDBRepository } from './indexeddb-repository';
import { MemoryRepository } from './memory-repository';
import { DEFAULT_USER_SETTINGS, type NewsRepository, type NewsStateSnapshot } from './types';

export { HttpNewsRepository, IndexedDBRepository, MemoryRepository, DEFAULT_USER_SETTINGS };
export type { NewsRepository, NewsStateSnapshot };

function isSnapshotEmpty(snapshot: NewsStateSnapshot): boolean {
  return (
    snapshot.events.length === 0 &&
    snapshot.bookmarks.length === 0 &&
    snapshot.rules.length === 0 &&
    snapshot.exclusionRules.length === 0 &&
    snapshot.dismissedArticleIds.length === 0 &&
    !snapshot.settings.onboardingCompleted
  );
}

async function readLocalIndexedDbSnapshot(): Promise<NewsStateSnapshot | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const localRepo = new IndexedDBRepository();
    const [events, bookmarks, rules, exclusionRules, dismissedArticleIds, settings] =
      await Promise.all([
        localRepo.getEvents(),
        localRepo.getBookmarks(),
        localRepo.getKeywordRules(),
        localRepo.getExclusionRules(),
        localRepo.getDismissedArticleIds(),
        localRepo.getSettings(),
      ]);

    const readArticleIds = Array.from(
      new Set(events.filter((e) => e.type === 'click').map((e) => e.articleId))
    );

    const snapshot: NewsStateSnapshot = {
      events,
      readArticleIds,
      bookmarks,
      rules,
      exclusionRules,
      dismissedArticleIds,
      settings,
    };
    return isSnapshotEmpty(snapshot) ? null : snapshot;
  } catch {
    return null;
  }
}

/**
 * Create the default repository:
 * 1. In browser contexts where `/api/state` is reachable, use `HttpNewsRepository`
 *    (backed by server-side SQLite so phone and desktop share one profile).
 *    If the server DB is brand-new and empty while local IndexedDB has prior data,
 *    performs a one-time automatic migration up to the server.
 * 2. Otherwise fall back cleanly to IndexedDB -> MemoryRepository (offline/tests/SSR).
 */
export async function createDefaultRepository(): Promise<NewsRepository> {
  if (typeof window !== 'undefined' && typeof globalThis.fetch === 'function') {
    try {
      const httpRepo = new HttpNewsRepository('/api/state');
      const serverSnapshot = await httpRepo.getStateSnapshot();
      if (isSnapshotEmpty(serverSnapshot)) {
        const localSnapshot = await readLocalIndexedDbSnapshot();
        if (localSnapshot) {
          try {
            await httpRepo.importSnapshot(localSnapshot);
          } catch {
            // Keep server repository connected even if migration requires login (401).
          }
        }
      }
      return httpRepo;
    } catch {
      // Server state endpoint unavailable (e.g., unit tests or offline); fall back below.
    }
  }

  if (typeof indexedDB === 'undefined') {
    return new MemoryRepository();
  }

  try {
    const repo = new IndexedDBRepository();
    await repo.getSettings();
    return repo;
  } catch {
    return new MemoryRepository();
  }
}
