import { NextResponse, type NextRequest } from 'next/server';
import { attachSlidingSessionCookieIfNeeded, getAuthStatusFromRequest } from '@/server/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const status = getAuthStatusFromRequest(request);
  const response = NextResponse.json(status, {
    headers: { 'Cache-Control': 'no-store' },
  });
  return attachSlidingSessionCookieIfNeeded(request, response);
}
