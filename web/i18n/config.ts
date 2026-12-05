// Supported locales. Order is the order shown in the language switcher.
// English ships fully populated; other bundles overlay on top of `en` so
// untranslated keys fall through to English instead of throwing.
export const SUPPORTED_LOCALES = [
  'en', 'de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'ja', 'zh', 'ko', 'hu', 'tr', 'ru', 'ar',
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = 'en';

// Conventional Next.js locale cookie name. Compatible with browsers and
// tooling that already key off NEXT_LOCALE; also consumed by middleware
// and the language switcher in /settings.
export const LOCALE_COOKIE = 'NEXT_LOCALE';

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  nl: 'Nederlands',
  pl: 'Polski',
  pt: 'Português',
  ja: '日本語',
  zh: '中文',
  ko: '한국어',
  hu: 'Magyar',
  tr: 'Türkçe',
  ru: 'Русский',
  ar: 'العربية',
};

// Locales that render right-to-left. Drives `<html dir>` and Mantine's
// DirectionProvider so layout, scrollbars, and component anchors flip
// correctly. Add new RTL locales here (fa, he, ur) before shipping bundles.
export const RTL_LOCALES: ReadonlySet<SupportedLocale> = new Set(['ar']);

export type Direction = 'ltr' | 'rtl';

export function getDirection(locale: SupportedLocale): Direction {
  return RTL_LOCALES.has(locale) ? 'rtl' : 'ltr';
}

export function isRtlLocale(locale: SupportedLocale): boolean {
  return RTL_LOCALES.has(locale);
}

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string'
    && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}
