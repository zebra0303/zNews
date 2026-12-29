'use client';

import { useEffect } from 'react';
import { syncAndroidAppMarker } from '@/domain/theme';

/**
 * Registers the PWA Service Worker (`/sw.js`) and marks the root document when running
 * inside the native zNews Android WebView so bottom sheets clear the overlaid dock.
 */
export function PwaRegister() {
  useEffect(() => {
    syncAndroidAppMarker();

    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const isSecureOrigin =
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecureOrigin) {
      return;
    }

    navigator.serviceWorker
      .register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      .catch(() => {
        // Ignore registration errors in restricted WebViews or private browsing modes.
      });
  }, []);

  return null;
}
