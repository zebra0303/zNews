import { extractKeywords } from '@/domain/keywords/extractor';
import { stripHtmlAndDecode } from '@/domain/keywords/normalizer';
import type { Article } from '@/domain/types';
import { createArticleId, sanitizeHttpUrl } from '@/domain/url';
import { enrichArticlesWithOpenGraph } from '@/server/og-enricher';
import { getServerRepository } from '@/server/sqlite-repository';
import { TtlCache } from '@/server/ttl-cache';
import { fetchWithTimeout, safeIsoDate, truncateText } from '@/server/xml-parser';

const HN_TOP_STORIES_URL = 'https://hacker-news.firebaseio.com/v0/topstories.json';
const HN_ITEM_URL = (id: number) => `https://hacker-news.firebaseio.com/v0/item/${id}.json`;
const HN_TOP_LIMIT = 10;
const HN_ITEM_TIMEOUT_MS = 5000;
const HN_CACHE_TTL_MS = 10 * 60 * 1000;

const hnCache = new TtlCache<Article[]>(20);

export interface HackerNewsRawItem {
  id: number;
  type?: string;
  title?: string;
  url?: string;
  text?: string;
  time?: number;
  score?: number;
  descendants?: number;
  deleted?: boolean;
  dead?: boolean;
}

/**
 * Normalizes a raw Hacker News Firebase item into an Article, returning null if skipped or unsafe.
 */
export function normalizeHackerNewsItem(item: HackerNewsRawItem): Article | null {
  if (!item || typeof item.id !== 'number') return null;
  if (item.deleted || item.dead || item.type !== 'story') return null;

  const cleanTitle = item.title ? stripHtmlAndDecode(item.title) : '';
  if (!cleanTitle) return null;

  const rawUrl = item.url?.trim() ? item.url : `https://news.ycombinator.com/item?id=${item.id}`;
  const safeUrl = sanitizeHttpUrl(rawUrl);
  if (!safeUrl) return null;

  const cleanText = item.text ? stripHtmlAndDecode(item.text) : '';
  const summary = cleanText
    ? truncateText(cleanText, 300)
    : typeof item.score === 'number' || typeof item.descendants === 'number'
      ? `Hacker News · ${item.score ?? 0} points · ${item.descendants ?? 0} comments`
      : 'Hacker News top story';

  const publishedAt =
    typeof item.time === 'number' && Number.isFinite(item.time)
      ? safeIsoDate(item.time * 1000)
      : safeIsoDate(undefined);

  return {
    id: createArticleId(safeUrl),
    title: cleanTitle,
    summary,
    url: safeUrl,
    source: 'hn',
    sourceLabel: 'Hacker News',
    category: 'tech',
    language: 'en',
    publishedAt,
    keywords: extractKeywords({
      title: cleanTitle,
      summary: cleanText || undefined,
    }),
  };
}

/**
 * Fetches top Hacker News stories with parallel item resolution and 10-minute TTL caching.
 */
export async function fetchHackerNewsArticles(bypassCache = false): Promise<Article[]> {
  return hnCache.getOrLoad(
    'hn:topstories',
    HN_CACHE_TTL_MS,
    async () => {
      const topRes = await fetchWithTimeout(HN_TOP_STORIES_URL, 7000, 'application/json');
      if (!topRes.ok) {
        throw new Error(`Hacker News topstories failed with HTTP ${topRes.status}`);
      }

      const ids = (await topRes.json()) as unknown;
      if (!Array.isArray(ids)) {
        throw new Error('Hacker News topstories response was not an array');
      }

      const targetIds = ids
        .filter((id): id is number => typeof id === 'number' && Number.isInteger(id))
        .slice(0, HN_TOP_LIMIT);

      const itemResults = await Promise.allSettled(
        targetIds.map(async (id) => {
          const res = await fetchWithTimeout(
            HN_ITEM_URL(id),
            HN_ITEM_TIMEOUT_MS,
            'application/json'
          );
          if (!res.ok) return null;
          const raw = (await res.json()) as HackerNewsRawItem | null;
          return raw ? normalizeHackerNewsItem(raw) : null;
        })
      );

      const articles: Article[] = [];
      for (const result of itemResults) {
        if (result.status === 'fulfilled' && result.value) {
          articles.push(result.value);
        }
      }

      let repo;
      try {
        repo = getServerRepository();
      } catch {
        repo = undefined;
      }
      return enrichArticlesWithOpenGraph(articles, repo ? { repo } : undefined);
    },
    {
      bypassCache,
      shouldCache: (items) => items.length > 0,
    }
  );
}
