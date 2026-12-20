import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, createArticleId, sanitizeHttpUrl } from './url';

describe('url utilities', () => {
  it('accepts valid http/https URLs and rejects unsafe schemes', () => {
    expect(sanitizeHttpUrl('https://example.com/news?a=1')).toBe('https://example.com/news?a=1');
    expect(sanitizeHttpUrl('http://arxiv.org/abs/2601.00001')).toBe(
      'http://arxiv.org/abs/2601.00001'
    );
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeHttpUrl('data:text/html,<h1>hi</h1>')).toBeNull();
    expect(sanitizeHttpUrl('not a url')).toBeNull();
    expect(sanitizeHttpUrl('   ')).toBeNull();
  });

  it('canonicalizes tracking params, hashes, sorted params, and trailing slashes consistently', () => {
    const a = canonicalizeUrl(
      'https://Example.com/post/42/?utm_source=hn&utm_medium=web&b=2&id=9#section-1'
    );
    const b = canonicalizeUrl(
      'https://example.com/post/42?id=9&ref=newsletter&fbclid=abc&gclid=xyz&mc_cid=1&mc_eid=2&b=2'
    );
    expect(a).toBe('https://example.com/post/42?b=2&id=9');
    expect(a).toBe(b);
    expect(canonicalizeUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('produces identical deterministic article IDs for equivalent URLs', () => {
    const id1 = createArticleId('https://example.com/a/?utm_campaign=x');
    const id2 = createArticleId('https://example.com/a');
    const id3 = createArticleId('https://example.com/b');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
    expect(id1).toMatch(/^art_[a-f0-9]{16}$/);
  });
});
