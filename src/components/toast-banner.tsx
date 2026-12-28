'use client';

import { ToastContainer } from '@zebra/core/client';
import type { ToastNotice } from '@/store/use-news-store';
import { useToastStore } from '@/store/use-toast-store';

export interface ToastBannerProps {
  toast: ToastNotice | null;
  onDismiss: () => void;
  durationMs?: number;
}

/**
 * Renders an isolated toast notification via @zebra/core/client ToastContainer.
 */
export function ToastBanner({ toast, onDismiss }: ToastBannerProps) {
  if (!toast) return null;
  return (
    <ToastContainer
      toasts={[{ id: String(toast.id), message: toast.message, type: toast.tone }]}
      removeToast={onDismiss}
      closeLabel="알림 닫기"
      className="sm:items-center sm:justify-end"
      toastClassName="rounded-xl border-stone-200/90 bg-white/95 text-zinc-900 shadow-xl backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100"
    />
  );
}

/**
 * Isolated store-connected toast host backed by @zebra/core/client createToastStore
 * so showing/dismissing toasts never re-renders parent views.
 */
export function StoreToastBanner() {
  const toasts = useToastStore((s) => s.toasts);
  const removeToast = useToastStore((s) => s.removeToast);

  return (
    <ToastContainer
      toasts={toasts}
      removeToast={removeToast}
      closeLabel="알림 닫기"
      className="sm:items-center sm:justify-end"
      toastClassName="rounded-xl border-stone-200/90 bg-white/95 text-zinc-900 shadow-xl backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-100"
    />
  );
}
