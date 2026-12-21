import { cookies } from 'next/headers';
import { ZNewsApp } from '@/components/znews-app';
import {
  isValidLanguageFilter,
  isValidSortOrder,
  LANGUAGE_COOKIE_NAME,
  SORT_ORDER_COOKIE_NAME,
} from '@/domain/preferences-cookie';
import { getAuthStatusFromCookieValue, SESSION_COOKIE_NAME } from '@/server/auth';

export default async function HomePage() {
  const cookieStore = await cookies();
  const rawSort = cookieStore.get(SORT_ORDER_COOKIE_NAME)?.value;
  const rawLang = cookieStore.get(LANGUAGE_COOKIE_NAME)?.value;
  const auth = getAuthStatusFromCookieValue(cookieStore.get(SESSION_COOKIE_NAME)?.value);

  return (
    <ZNewsApp
      initialSortOrder={isValidSortOrder(rawSort) ? rawSort : undefined}
      initialLanguage={isValidLanguageFilter(rawLang) ? rawLang : undefined}
      initialAuthEnabled={auth.authEnabled}
      initialAuthenticated={auth.authenticated}
    />
  );
}
