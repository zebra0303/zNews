import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ZNewsApp } from '@/components/znews-app';
import {
  isValidLanguageFilter,
  isValidSortOrder,
  LANGUAGE_COOKIE_NAME,
  SORT_ORDER_COOKIE_NAME,
} from '@/domain/preferences-cookie';
import { getAuthenticatedSessionFromCookie, SESSION_COOKIE_NAME } from '@/server/auth';

export default async function HomePage() {
  const cookieStore = await cookies();
  const auth = getAuthenticatedSessionFromCookie(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!auth) {
    redirect('/login');
  }

  const rawSort = cookieStore.get(SORT_ORDER_COOKIE_NAME)?.value;
  const rawLang = cookieStore.get(LANGUAGE_COOKIE_NAME)?.value;

  return (
    <ZNewsApp
      initialSortOrder={isValidSortOrder(rawSort) ? rawSort : undefined}
      initialLanguage={isValidLanguageFilter(rawLang) ? rawLang : undefined}
      initialUser={auth.user}
    />
  );
}
