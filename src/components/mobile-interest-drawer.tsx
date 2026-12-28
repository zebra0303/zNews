'use client';

import { X } from 'lucide-react';
import { useCallback, useId } from 'react';
import { useNativeDialog } from '@/hooks/use-native-dialog';
import { InterestPanel, type InterestPanelProps } from './interest-panel';

export interface MobileInterestDrawerProps extends InterestPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Mobile/tablet thumb-friendly bottom sheet for the Interest leaderboard and settings.
 * Auto-closes after picking a keyword filter so the updated feed is immediately visible.
 */
export function MobileInterestDrawer({
  isOpen,
  onClose,
  onSelectKeywordFilter,
  ...panelProps
}: MobileInterestDrawerProps) {
  const titleId = useId();
  const { dialogRef, dialogProps } = useNativeDialog({
    isOpen,
    onDismiss: onClose,
  });

  // Automatically close the mobile sheet when the user taps a keyword filter
  const handleSelectKeywordAndClose = useCallback(
    (keyword: string | null) => {
      onSelectKeywordFilter(keyword);
      onClose();
    },
    [onSelectKeywordFilter, onClose]
  );

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...dialogProps}
      className="znews-sheet fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-3xl border-t border-stone-200/90 bg-[#faf9f6] p-0 text-zinc-900 shadow-2xl sm:mx-auto sm:max-w-lg sm:border-x dark:border-zinc-800 dark:bg-[#0b0c0f] dark:text-zinc-100"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <div className="shrink-0 border-b border-stone-200/90 bg-[#faf9f6]/95 px-4 pt-2.5 pb-3 dark:border-zinc-800 dark:bg-[#0b0c0f]/95">
          <div
            aria-hidden="true"
            className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-stone-300 dark:bg-zinc-700"
          />
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-sm font-extrabold tracking-tight">
              관심사 및 필터 설정
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-stone-600 transition-colors hover:bg-stone-200/70 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pb-safe min-h-0 flex-1 overflow-y-auto p-4">
          <InterestPanel {...panelProps} onSelectKeywordFilter={handleSelectKeywordAndClose} />
        </div>
      </div>
    </dialog>
  );
}
