/**
 * Formats an ISO date string into a concise Korean relative timestamp (e.g. "12분 전", "3시간 전").
 */
export function formatRelativeTime(isoDate: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) {
    return '';
  }
  const diffMs = Math.max(0, nowMs - parsed);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay}일 전`;
  return new Date(parsed).toISOString().slice(0, 10);
}

/**
 * Formats a Unix epoch timestamp (ms) into `YYYY-MM-DD`, returning `-` for non-finite values.
 */
export function formatIsoDate(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '-';
  return new Date(timestamp).toISOString().slice(0, 10);
}
