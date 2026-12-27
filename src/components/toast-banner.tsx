'use client';

import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useEffect } from 'react';
import { type ToastNotice, useNewsStore } from '@/store/use-news-store';

export interface ToastBannerProps {
  toast: ToastNotice | null;
  onDismiss: () => void;
  durationMs?: number;
}

export function ToastBanner({ toast, onDismiss, durationMs = 2600 }: ToastBannerProps) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss, durationMs]);

  if (!toast) return null;

  const Icon =
    toast.tone === 'success' ? CheckCircle2 : toast.tone === 'warning' ? AlertTriangle : Info;
  const iconClass =
    toast.tone === 'success'
      ? 'text-emerald-400 dark:text-emerald-500'
      : toast.tone === 'warning'
        ? 'text-amber-400 dark:text-amber-500'
        : 'text-indigo-300 dark:text-indigo-500';

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4"
    >
      <div className="pointer-events-auto inline-flex max-w-md items-center gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/95 px-3.5 py-2.5 text-xs font-semibold text-zinc-50 shadow-xl backdrop-blur-md dark:border-zinc-200/80 dark:bg-zinc-100/95 dark:text-zinc-950">
        <Icon className={`h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
        <span className="leading-snug">{toast.message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="알림 닫기"
          className="ml-1 rounded-md p-0.5 opacity-70 transition-opacity hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Isolated store-connected toast host so showing/dismissing toasts never re-renders parent views.
 */
export function StoreToastBanner({ durationMs }: { durationMs?: number }) {
  const toast = useNewsStore((s) => s.toast);
  const clearToast = useNewsStore((s) => s.clearToast);
  return <ToastBanner toast={toast} onDismiss={clearToast} durationMs={durationMs} />;
}
