'use client';

import { type RefObject, useEffect, useRef } from 'react';

export interface UseNativeDialogOptions {
  isOpen: boolean;
  onDismiss: () => void | Promise<void>;
  canDismiss?: boolean;
  onAfterOpen?: () => void;
}

/**
 * Manages native HTML `<dialog>` open/close synchronization, backdrop click dismissal,
 * and cancel/close event forwarding consistently across modals and drawers.
 */
export function useNativeDialog({
  isOpen,
  onDismiss,
  canDismiss = true,
  onAfterOpen,
}: UseNativeDialogOptions): {
  dialogRef: RefObject<HTMLDialogElement | null>;
  dialogProps: {
    onCancel: (event: React.SyntheticEvent<HTMLDialogElement>) => void;
    onClose: () => void;
    closedby: 'any';
  };
} {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const isOpenRef = useRef(isOpen);
  const canDismissRef = useRef(canDismiss);
  const onDismissRef = useRef(onDismiss);
  const onAfterOpenRef = useRef(onAfterOpen);

  useEffect(() => {
    isOpenRef.current = isOpen;
    canDismissRef.current = canDismiss;
    onDismissRef.current = onDismiss;
    onAfterOpenRef.current = onAfterOpen;
  }, [isOpen, canDismiss, onDismiss, onAfterOpen]);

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
      onAfterOpenRef.current?.();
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

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog || !canDismissRef.current || !isOpenRef.current) return;
      if (event.clientX === 0 && event.clientY === 0) return;
      const rect = dialog.getBoundingClientRect();
      const clickedOutside =
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom;
      if (clickedOutside) {
        void onDismissRef.current();
      }
    };

    dialog.addEventListener('click', handleBackdropClick);
    return () => dialog.removeEventListener('click', handleBackdropClick);
  }, []);

  return {
    dialogRef,
    dialogProps: {
      onCancel: (event) => {
        event.preventDefault();
        if (isOpenRef.current && canDismissRef.current) {
          void onDismissRef.current();
        }
      },
      onClose: () => {
        if (isOpenRef.current && canDismissRef.current) {
          void onDismissRef.current();
        }
      },
      closedby: 'any',
    },
  };
}
