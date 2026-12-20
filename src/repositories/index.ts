import { IndexedDBRepository } from './indexeddb-repository';
import { MemoryRepository } from './memory-repository';
import { DEFAULT_USER_SETTINGS, type NewsRepository } from './types';

export { IndexedDBRepository, MemoryRepository, DEFAULT_USER_SETTINGS };
export type { NewsRepository };

/**
 * Create the default repository, preferring IndexedDB when available and
 * falling back to an in-memory repository in SSR or restricted browser modes.
 */
export async function createDefaultRepository(): Promise<NewsRepository> {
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
