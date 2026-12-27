import type { Article, OfflineArticleRecord } from '@/domain/types';
import type { OfflineCacheStore } from '@/repositories/offline-cache';

type ToastTone = 'info' | 'success' | 'warning';

interface ReaderExtractEntry {
  paragraphs?: string[];
  byline?: string;
  imageUrl?: string;
  fallbackOnly?: boolean;
}

export interface OfflineActionsSliceState {
  offlineArticlesById: Record<string, OfflineArticleRecord>;
  savingOfflineIds: string[];
  isBatchSavingOffline: boolean;
}

export interface OfflineActionsDeps {
  get: () => OfflineActionsSliceState;
  set: (
    partial:
      | Partial<OfflineActionsSliceState>
      | ((state: OfflineActionsSliceState) => Partial<OfflineActionsSliceState>)
  ) => void;
  fetcher: typeof fetch;
  offlineCache: OfflineCacheStore;
  now: () => number;
  notify: (message: string, tone?: ToastTone) => void;
}

function toReaderRequestItem(article: Article) {
  return {
    id: article.id,
    url: article.url,
    title: article.title,
    summary: article.summary,
    imageUrl: article.imageUrl,
  };
}

/**
 * Encapsulates offline article persistence actions (single save, batch prefetch, remove, clear)
 * so the main Zustand store stays focused on state orchestration.
 */
export function createOfflineActions({
  get,
  set,
  fetcher,
  offlineCache,
  now,
  notify,
}: OfflineActionsDeps) {
  return {
    async saveArticleOffline(article: Article, options?: { silent?: boolean }) {
      const existing = get().offlineArticlesById[article.id];
      if (existing && !existing.fallbackOnly) {
        return existing;
      }
      if (get().savingOfflineIds.includes(article.id)) {
        return existing ?? null;
      }

      set((state) => ({
        savingOfflineIds: state.savingOfflineIds.includes(article.id)
          ? state.savingOfflineIds
          : [...state.savingOfflineIds, article.id],
      }));

      try {
        let paragraphs: string[] = article.summary.trim() ? [article.summary.trim()] : [];
        let byline: string | undefined;
        let imageUrl: string | undefined = article.imageUrl;
        let fallbackOnly = true;

        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (isOnline) {
          try {
            const res = await fetcher('/api/articles/reader', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ articles: [toReaderRequestItem(article)] }),
            });
            if (res.ok) {
              const payload = (await res.json()) as {
                contents?: Record<string, ReaderExtractEntry>;
              };
              const extracted = payload.contents?.[article.id];
              if (extracted && Array.isArray(extracted.paragraphs)) {
                if (extracted.paragraphs.length > 0) {
                  paragraphs = extracted.paragraphs;
                }
                byline = extracted.byline;
                imageUrl = extracted.imageUrl ?? imageUrl;
                fallbackOnly = Boolean(extracted.fallbackOnly);
              }
            }
          } catch {
            // Fall back to saving summary snapshot locally.
          }
        }

        const record: OfflineArticleRecord = {
          articleId: article.id,
          article: {
            ...article,
            keywords: [...article.keywords],
            ...(imageUrl ? { imageUrl } : {}),
          },
          paragraphs,
          ...(byline ? { byline } : {}),
          ...(imageUrl ? { imageUrl } : {}),
          fallbackOnly,
          savedAt: now(),
        };

        await offlineCache.saveOfflineArticles([record]);
        set((state) => ({
          offlineArticlesById: {
            ...state.offlineArticlesById,
            [record.articleId]: record,
          },
        }));
        if (!options?.silent) {
          notify(
            fallbackOnly
              ? '기사 요약을 오프라인 저장함에 보관했습니다.'
              : '기사 본문을 오프라인 저장함에 보관했습니다.',
            'success'
          );
        }
        return record;
      } finally {
        set((state) => ({
          savingOfflineIds: state.savingOfflineIds.filter((id) => id !== article.id),
        }));
      }
    },

    async saveArticlesOfflineBatch(
      articles: Article[],
      options?: { silent?: boolean; maxCount?: number }
    ) {
      if (get().isBatchSavingOffline) return 0;
      const maxCount = Math.min(10, Math.max(1, options?.maxCount ?? 10));
      const existingMap = get().offlineArticlesById;
      const targets = articles
        .filter((a) => !existingMap[a.id] || existingMap[a.id].fallbackOnly)
        .slice(0, maxCount);

      if (targets.length === 0) {
        if (!options?.silent) {
          notify('표시된 기사가 이미 오프라인에 저장되어 있습니다.', 'info');
        }
        return 0;
      }

      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isOnline) {
        if (!options?.silent) {
          notify('오프라인 상태에서는 새 기사를 저장할 수 없습니다.', 'warning');
        }
        return 0;
      }

      set({ isBatchSavingOffline: true });
      try {
        const res = await fetcher('/api/articles/reader', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ articles: targets.map(toReaderRequestItem) }),
        });
        if (!res.ok) {
          if (!options?.silent) {
            notify('오프라인 저장 요청에 실패했습니다.', 'warning');
          }
          return 0;
        }

        const payload = (await res.json()) as {
          contents?: Record<string, ReaderExtractEntry>;
        };
        const contents = payload.contents ?? {};
        const savedAt = now();
        const records: OfflineArticleRecord[] = [];

        for (const article of targets) {
          const extracted = contents[article.id];
          const fallbackSummary = article.summary.trim() ? [article.summary.trim()] : [];
          const paragraphs =
            extracted && Array.isArray(extracted.paragraphs) && extracted.paragraphs.length > 0
              ? extracted.paragraphs
              : fallbackSummary;
          const imageUrl = extracted?.imageUrl ?? article.imageUrl;
          records.push({
            articleId: article.id,
            article: {
              ...article,
              keywords: [...article.keywords],
              ...(imageUrl ? { imageUrl } : {}),
            },
            paragraphs,
            ...(extracted?.byline ? { byline: extracted.byline } : {}),
            ...(imageUrl ? { imageUrl } : {}),
            fallbackOnly: extracted ? Boolean(extracted.fallbackOnly) : true,
            savedAt,
          });
        }

        await offlineCache.saveOfflineArticles(records);
        set((state) => {
          const nextMap = { ...state.offlineArticlesById };
          for (const rec of records) {
            nextMap[rec.articleId] = rec;
          }
          return { offlineArticlesById: nextMap };
        });

        if (!options?.silent) {
          notify(`기사 ${records.length}건을 오프라인 저장함에 보관했습니다.`, 'success');
        }
        return records.length;
      } catch {
        if (!options?.silent) {
          notify('오프라인 저장 중 네트워크 오류가 발생했습니다.', 'warning');
        }
        return 0;
      } finally {
        set({ isBatchSavingOffline: false });
      }
    },

    async removeOfflineArticle(articleId: string) {
      await offlineCache.removeOfflineArticle(articleId);
      set((state) => {
        if (!state.offlineArticlesById[articleId]) return state;
        const next = { ...state.offlineArticlesById };
        delete next[articleId];
        return { offlineArticlesById: next };
      });
      notify('오프라인 저장함에서 삭제했습니다.', 'info');
    },

    async clearOfflineArticles() {
      await offlineCache.clearOfflineArticles();
      set({ offlineArticlesById: {} });
      notify('오프라인 저장함을 비웠습니다.', 'info');
    },
  };
}
