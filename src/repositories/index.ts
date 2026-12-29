import { ApiError } from '@zebra/core';
import { AuthRequiredError, HttpNewsRepository } from './http-repository';
import { IndexedDBRepository } from './indexeddb-repository';
import { MemoryRepository } from './memory-repository';
import { DEFAULT_USER_SETTINGS, type NewsRepository, type NewsStateSnapshot } from './types';

export { HttpNewsRepository, IndexedDBRepository, MemoryRepository, DEFAULT_USER_SETTINGS };
export type { NewsRepository, NewsStateSnapshot };

/**
 * Create the default repository:
 * 1. In browser contexts where `/api/state` is reachable, use `HttpNewsRepository`
 *    (backed by user-scoped server-side SQLite so phone and desktop share one account).
 *    Auth errors (401) are re-thrown so the store triggers session-expired redirect.
 * 2. Otherwise fall back cleanly to IndexedDB -> MemoryRepository (offline/tests/SSR).
 */
export async function createDefaultRepository(): Promise<NewsRepository> {
  if (typeof window !== 'undefined' && typeof globalThis.fetch === 'function') {
    try {
      const httpRepo = new HttpNewsRepository('/api/state');
      await httpRepo.getStateSnapshot();
      return httpRepo;
    } catch (err) {
      if (err instanceof AuthRequiredError || (ApiError.isApiError(err) && err.status === 401)) {
        throw err instanceof AuthRequiredError ? err : new AuthRequiredError();
      }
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
