interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface GetOrLoadOptions<T> {
  bypassCache?: boolean;
  /** Optional predicate to skip caching empty/unhelpful results. Defaults to caching all results. */
  shouldCache?: (value: T) => boolean;
  /** Optional dynamic TTL calculator (e.g. shorter TTL for empty results). */
  resolveTtlMs?: (value: T) => number;
}

/**
 * Bounded in-memory TTL cache with true LRU recency promotion on `get()`
 * and in-flight request coalescing via `getOrLoad()` to prevent upstream stampedes.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 200) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (nowMs >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // Promote accessed entry to most-recently-used position.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number, nowMs = Date.now()): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { value, expiresAt: nowMs + ttlMs });
  }

  /**
   * Returns a cached value if fresh; otherwise runs `loader` while coalescing
   * concurrent requests for the same key into a single upstream call.
   */
  async getOrLoad(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    options: GetOrLoadOptions<T> = {}
  ): Promise<T> {
    const bypassCache = options.bypassCache === true;
    if (!bypassCache) {
      const cached = this.get(key);
      if (cached !== undefined) {
        return cached;
      }
    }

    const flightKey = bypassCache ? `__bypass__:${key}` : key;
    const pending = this.inFlight.get(flightKey);
    if (pending) {
      return pending;
    }

    const promise = loader()
      .then((value) => {
        const shouldCache = options.shouldCache ? options.shouldCache(value) : true;
        if (shouldCache) {
          const finalTtl = options.resolveTtlMs ? options.resolveTtlMs(value) : ttlMs;
          if (finalTtl > 0) {
            this.set(key, value, finalTtl);
          }
        }
        return value;
      })
      .finally(() => {
        this.inFlight.delete(flightKey);
      });

    this.inFlight.set(flightKey, promise);
    return promise;
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }
}
