import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  SUPPORTED_LOCALES,
  isSupportedLocale,
  type SupportedLocale,
} from './config';

import enMessages from './messages/en.json';
import deMessages from './messages/de.json';
import frMessages from './messages/fr.json';
import esMessages from './messages/es.json';
import itMessages from './messages/it.json';
import nlMessages from './messages/nl.json';
import plMessages from './messages/pl.json';
import ptMessages from './messages/pt.json';
import jaMessages from './messages/ja.json';
import zhMessages from './messages/zh.json';
import koMessages from './messages/ko.json';
import huMessages from './messages/hu.json';
import trMessages from './messages/tr.json';
import ruMessages from './messages/ru.json';
import arMessages from './messages/ar.json';

// Pick the first supported locale from an Accept-Language header. We strip
// region tags (en-GB → en) because the message bundles are keyed by base
// language only.
function negotiateAcceptLanguage(value: string | null): SupportedLocale | null {
  if (!value) return null;
  const tags = value
    .split(',')
    .map((part) => part.split(';')[0]!.trim().toLowerCase())
    .map((tag) => tag.split('-')[0]!);
  for (const tag of tags) {
    if (isSupportedLocale(tag)) return tag;
  }
  return null;
}

// Deep-merge a translation overlay onto the English base. Missing keys in
// non-English bundles fall through to English instead of next-intl throwing
// a MISSING_MESSAGE error. This keeps placeholder locales shippable while
// translations roll in incrementally.
type MessageNode = string | MessageNode[] | { [key: string]: MessageNode };

function mergeMessages(base: MessageNode, overlay: MessageNode): MessageNode {
  if (Array.isArray(base)) return Array.isArray(overlay) ? overlay : base;
  if (Array.isArray(overlay)) return overlay;
  if (typeof base !== 'object' || base === null) return overlay ?? base;
  if (typeof overlay !== 'object' || overlay === null) return base;
  const result: { [key: string]: MessageNode } = { ...base };
  for (const key of Object.keys(overlay)) {
    const ov = overlay[key];
    const bv = (base as { [k: string]: MessageNode })[key];
    if (
      typeof ov === 'object' && ov !== null
      && typeof bv === 'object' && bv !== null
    ) {
      result[key] = mergeMessages(bv, ov);
    } else if (ov !== undefined) {
      result[key] = ov;
    }
  }
  return result;
}

// Static map keeps every locale bundle in the request graph. The
// previous dynamic-template `import(\`./messages/${locale}.json\`)`
// caused the production build to drop the locale JSON files, which
// surfaced as `context from NextIntlClientProvider was not found` on
// /settings/profile (ref:LOC-mot1mykp-1032rh) — getMessages() rejected,
// the layout never set up the provider, and every useTranslations call
// in the subtree threw.
const LOCALE_BUNDLES: Record<SupportedLocale, MessageNode> = {
  en: enMessages as MessageNode,
  de: deMessages as MessageNode,
  fr: frMessages as MessageNode,
  es: esMessages as MessageNode,
  it: itMessages as MessageNode,
  nl: nlMessages as MessageNode,
  pl: plMessages as MessageNode,
  pt: ptMessages as MessageNode,
  ja: jaMessages as MessageNode,
  zh: zhMessages as MessageNode,
  ko: koMessages as MessageNode,
  hu: huMessages as MessageNode,
  tr: trMessages as MessageNode,
  ru: ruMessages as MessageNode,
  ar: arMessages as MessageNode,
};

function loadMessages(locale: SupportedLocale): MessageNode {
  const base = LOCALE_BUNDLES.en;
  if (locale === 'en') return base;
  const overlay = LOCALE_BUNDLES[locale] ?? {};
  const merged = mergeMessages(base, overlay);

  // Pricing copy is part of the billing contract. Several legacy locale
  // bundles still describe retired founder scarcity and turn-based plans, so
  // keep this namespace on the audited English source until translations are
  // reviewed against the current successful-build + metered-credit model.
  if (
    typeof merged === 'object' && merged !== null && !Array.isArray(merged)
    && typeof base === 'object' && base !== null && !Array.isArray(base)
  ) {
    const pricing = base.pricing;
    if (pricing !== undefined) return { ...merged, pricing };
  }
  return merged;
}

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;

  let locale: SupportedLocale = DEFAULT_LOCALE;
  if (isSupportedLocale(cookieLocale)) {
    locale = cookieLocale;
  } else {
    const headerStore = await headers();
    const negotiated = negotiateAcceptLanguage(headerStore.get('accept-language'));
    if (negotiated) locale = negotiated;
  }

  const messages = loadMessages(locale) as Record<string, MessageNode>;
  return {
    locale,
    messages: messages as Record<string, string | Record<string, unknown>>,
  };
});

export { SUPPORTED_LOCALES };
