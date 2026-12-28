'use client';

import { createToastStore } from '@zebra/core/client';

// Shared toast store backed by @zebra/core/client for automatic timer cleanup and WCAG live regions
export const useToastStore = createToastStore({
  duration: 2600,
  maxToasts: 4,
});
