'use client';

import { X } from 'lucide-react';
import { useId } from 'react';
import { useNativeDialog } from '@/hooks/use-native-dialog';
import { InterestPanel, type InterestPanelProps } from './interest-panel';

export interface MobileInterestDrawerProps extends InterestPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export function MobileInterestDrawer({
  isOpen,
  onClose,
  ...panelProps
}: MobileInterestDrawerProps) {
  const titleId = useId();
  const { dialogRef, dialogProps } = useNativeDialog({
    isOpen,
    onDismiss: onClose,
  });

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...dialogProps}
      className="fixed top-0 right-0 bottom-0 left-auto m-0 h-full max-h-none w-[min(92vw,24rem)] max-w-none overflow-hidden border-l border-zinc-200 bg-zinc-50 p-0 text-zinc-900 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
    >
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-4 py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 id={titleId} className="text-base font-bold tracking-tight">
            관심사 및 필터 설정
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <InterestPanel {...panelProps} />
        </div>
      </div>
    </dialog>
  );
}
