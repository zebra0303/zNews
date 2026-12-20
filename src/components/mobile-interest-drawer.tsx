'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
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
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const isOpenRef = useRef(isOpen);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const clickedOutside =
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom;
      if (clickedOutside && isOpenRef.current) {
        onClose();
      }
    };

    dialog.addEventListener('click', handleBackdropClick);
    return () => dialog.removeEventListener('click', handleBackdropClick);
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (isOpenRef.current) {
          onClose();
        }
      }}
      onClose={() => {
        if (isOpenRef.current) {
          onClose();
        }
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="my-0 mr-0 ml-auto h-dvh max-h-dvh w-full max-w-sm border-l border-stone-200 bg-stone-50 p-0 text-stone-900 shadow-2xl open:flex open:flex-col dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
    >
      <div className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 id={titleId} className="text-base font-bold tracking-tight">
          관심사 및 필터 설정
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="rounded-lg p-1.5 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <InterestPanel {...panelProps} />
      </div>
    </dialog>
  );
}
