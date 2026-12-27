import { describe, expect, it, vi } from 'vitest';
import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  it('promotes accessed keys to MRU on get() so hot entries survive eviction', () => {
    const cache = new TtlCache<string>(2);
    cache.set('hot', 'v-hot', 60_000, 1000);
    cache.set('cold', 'v-cold', 60_000, 1000);

    // Touch 'hot' so 'cold' becomes least-recently-used
    expect(cache.get('hot', 1500)).toBe('v-hot');

    cache.set('new', 'v-new', 60_000, 2000);

    expect(cache.get('hot', 2500)).toBe('v-hot');
    expect(cache.get('new', 2500)).toBe('v-new');
    expect(cache.get('cold', 2500)).toBeUndefined();
  });

  it('expires entries once TTL elapses', () => {
    const cache = new TtlCache<number>(10);
    cache.set('k', 42, 5000, 10_000);
    expect(cache.get('k', 14_999)).toBe(42);
    expect(cache.get('k', 15_000)).toBeUndefined();
  });

  it('coalesces concurrent getOrLoad calls for the same key into one upstream loader call', async () => {
    const cache = new TtlCache<string>(10);
    let resolveLoader!: (value: string) => void;
    const loader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLoader = resolve;
        })
    );

    const p1 = cache.getOrLoad('feed:ko', 60_000, loader);
    const p2 = cache.getOrLoad('feed:ko', 60_000, loader);
    const p3 = cache.getOrLoad('feed:ko', 60_000, loader);

    expect(loader).toHaveBeenCalledTimes(1);
    resolveLoader('fresh-payload');

    expect(await Promise.all([p1, p2, p3])).toEqual([
      'fresh-payload',
      'fresh-payload',
      'fresh-payload',
    ]);

    // Subsequent call hits cache without invoking loader again
    expect(await cache.getOrLoad('feed:ko', 60_000, loader)).toBe('fresh-payload');
    expect(loader).toHaveBeenCalledTimes(1);

    // bypassCache forces reload and updates cached value
    const loader2 = vi.fn(async () => 'refreshed-payload');
    expect(await cache.getOrLoad('feed:ko', 60_000, loader2, { bypassCache: true })).toBe(
      'refreshed-payload'
    );
    expect(cache.get('feed:ko')).toBe('refreshed-payload');
  });

  it('clears inFlight slot after loader rejection so subsequent calls retry cleanly', async () => {
    const cache = new TtlCache<string>(10);
    let attempts = 0;
    const loader = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient upstream failure');
      }
      return 'recovered';
    });

    await expect(cache.getOrLoad('retry:key', 60_000, loader)).rejects.toThrow(
      'transient upstream failure'
    );
    expect(await cache.getOrLoad('retry:key', 60_000, loader)).toBe('recovered');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('respects shouldCache and resolveTtlMs options', async () => {
    const cache = new TtlCache<string[]>(10);
    const emptyRes = await cache.getOrLoad('empty', 60_000, async () => [], {
      shouldCache: (items) => items.length > 0,
    });
    expect(emptyRes).toEqual([]);
    expect(cache.get('empty')).toBeUndefined();

    await cache.getOrLoad('custom-ttl', 60_000, async () => ['a'], {
      resolveTtlMs: (items) => (items.length > 0 ? 10_000 : 1_000),
    });
    expect(cache.get('custom-ttl')).toEqual(['a']);
  });
});
