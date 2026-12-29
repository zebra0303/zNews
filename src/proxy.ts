import { NextResponse, type NextRequest } from 'next/server';

// Keep cookie name inlined so proxy.ts stays completely decoupled from SQLite/Node modules.
const SESSION_COOKIE_NAME = 'znews_session';

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === '/' || pathname === '/admin' || pathname.startsWith('/admin/')) {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
    if (!sessionToken) {
      const loginUrl = new URL('/login', request.url);
      if (pathname !== '/') {
        loginUrl.searchParams.set('next', pathname);
      }
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|icons|favicon\\.ico|icon\\.png|apple-icon\\.png|manifest\\.webmanifest|sw\\.js).*)',
  ],
};
