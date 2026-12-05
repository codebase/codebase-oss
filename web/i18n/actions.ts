'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import {
  LOCALE_COOKIE,
  isSupportedLocale,
  type SupportedLocale,
} from './config';

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

// Persists the user's language choice in a long-lived cookie so the next
// request goes through getRequestConfig with the right messages bundle.
// revalidatePath('/', 'layout') re-renders the root layout (and every
// nested page) under the new locale without forcing a hard reload.
export async function setLocaleAction(locale: SupportedLocale): Promise<void> {
  if (!isSupportedLocale(locale)) {
    throw new Error(`Unsupported locale: ${String(locale)}`);
  }
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, locale, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ONE_YEAR_SECONDS,
  });
  revalidatePath('/', 'layout');
}
