'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { ConvexProvider, ConvexReactClient, useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';

const CONSENT_KEY = 'codebase.analytics.consent.v1';
type Consent = 'granted' | 'denied' | null;
type EventType = 'page_view' | 'cta_click' | 'pricing_conversion' | 'referral_visit' | 'signup_attribution';

function globalPrivacyControlEnabled() {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl);
}

function readConsent(): Consent {
  if (typeof window === 'undefined') return null;
  if (globalPrivacyControlEnabled()) return 'denied';
  try {
    const value = window.localStorage.getItem(CONSENT_KEY);
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null;
  }
}

function writeConsent(value: Exclude<Consent, null>) {
  try { window.localStorage.setItem(CONSENT_KEY, value); } catch { /* localStorage unavailable */ }
}

function referrerHost() {
  if (typeof document === 'undefined' || !document.referrer) return 'direct';
  try { return new URL(document.referrer).hostname || 'direct'; } catch { return 'direct'; }
}

function cleanPath(pathname: string, search: string) {
  const params = new URLSearchParams(search);
  for (const key of [...params.keys()]) {
    if (!/^(utm_|ref$|referral$|coupon$)/i.test(key)) params.delete(key);
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

function queryValue(params: URLSearchParams, key: string) {
  return params.get(key) || undefined;
}

function classifyPath(pathname: string, params: URLSearchParams): EventType[] {
  const events: EventType[] = ['page_view'];
  if (pathname.startsWith('/referrals') || params.has('ref') || params.has('referral')) events.push('referral_visit');
  if (pathname.startsWith('/login')) events.push('signup_attribution');
  if (pathname.startsWith('/checkout/success')) events.push('pricing_conversion');
  return events;
}

function classifyClick(element: Element): { target: string; ctaId: string } | null {
  const actionable = element.closest<HTMLElement>('a,button,[data-analytics-event]');
  if (!actionable) return null;
  const href = actionable instanceof HTMLAnchorElement ? actionable.getAttribute('href') || '' : '';
  const explicit = actionable.dataset.analyticsEvent || '';
  const target = href || explicit;
  if (!target) return null;
  if (!explicit && !/(workspace|sign-up|signup|pricing|checkout|referrals)/i.test(target)) return null;
  const ctaId = actionable.dataset.analyticsId || actionable.textContent?.trim() || target;
  return { target, ctaId };
}

/**
 * Convex-backed recorder. Lives under its own ConvexProvider (see below) so it
 * works on marketing routes that the route-gated ConvexClientProvider skips —
 * page_view/cta_click fire on every route, not just Convex routes.
 */
function AnalyticsRecorder({
  pathname,
  search,
  params,
}: {
  pathname: string;
  search: string;
  params: URLSearchParams;
}) {
  const record = useMutation(api.marketingAnalytics.record);

  const track = useMemo(() => {
    return (eventType: EventType, extra: { target?: string; ctaId?: string } = {}) => {
      record({
        eventType,
        path: cleanPath(pathname, search),
        referrerHost: referrerHost(),
        target: extra.target,
        ctaId: extra.ctaId,
        source: queryValue(params, 'utm_source'),
        medium: queryValue(params, 'utm_medium'),
        campaign: queryValue(params, 'utm_campaign'),
      }).catch(() => {});
    };
  }, [pathname, search, params, record]);

  useEffect(() => {
    for (const eventType of classifyPath(pathname, params)) track(eventType);
  }, [pathname, params, track]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? classifyClick(event.target) : null;
      if (target) track('cta_click', target);
    };
    document.addEventListener('click', onClick, { capture: true });
    return () => document.removeEventListener('click', onClick, { capture: true });
  }, [track]);

  return null;
}

export function ConsentGatedAnalytics() {
  const pathname = usePathname() || '/';
  const searchParams = useSearchParams();
  const [consent, setConsent] = useState<Consent>(null);
  const search = searchParams.toString();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const bannerRef = useRef<HTMLElement | null>(null);

  useEffect(() => setConsent(readConsent()), []);

  // A fixed bar cannot be allowed to simply sit on top of the page: on a short
  // viewport it lands squarely over whatever is at the bottom, and on /waitlist
  // that is the email field and the join button — both untappable until the
  // banner is dismissed. Publish its height so the scrolling container can
  // reserve the space, and take the attribute away the moment it is gone.
  const bannerVisible = consent === null
    && !globalPrivacyControlEnabled()
    && !pathname.startsWith('/workspace');

  useEffect(() => {
    const root = document.documentElement;
    const clear = () => {
      root.removeAttribute('data-consent-banner');
      root.style.removeProperty('--consent-banner-h');
    };
    if (!bannerVisible) { clear(); return clear; }
    const el = bannerRef.current;
    if (!el) return clear;
    const publish = () => {
      root.setAttribute('data-consent-banner', '');
      root.style.setProperty('--consent-banner-h', `${Math.ceil(el.getBoundingClientRect().height) + 24}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => { ro.disconnect(); clear(); };
  }, [bannerVisible]);

  // Self-contained client: analytics must record on every route, including the
  // marketing pages where routeNeedsConvex() is false and the layout provider
  // supplies no ConvexProvider. Created only after consent; the websocket opens
  // lazily on the first mutation, so it costs nothing for unconsented visitors.
  const client = useMemo(() => {
    if (consent !== 'granted') return null;
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    return url ? new ConvexReactClient(url) : null;
  }, [consent]);

  useEffect(() => () => { client?.close().catch(() => {}); }, [client]);

  return (
    <>
      {client && (
        <ConvexProvider client={client}>
          <AnalyticsRecorder pathname={pathname} search={search} params={params} />
        </ConvexProvider>
      )}
      {bannerVisible && (
        <aside
          aria-label="Analytics consent"
          ref={bannerRef}
          style={{
            position: 'fixed',
            left: 'auto',
            right: 16,
            bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
            zIndex: 1000,
            width: 'min(420px, calc(100vw - 32px))',
            padding: '6px 8px',
            borderRadius: 10,
            border: '1px solid rgba(255,255,255,0.16)',
            background: 'rgba(12, 8, 22, 0.94)',
            color: 'rgba(255,255,255,0.9)',
            boxShadow: '0 12px 36px rgba(0,0,0,0.36)',
            backdropFilter: 'blur(16px)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <p style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 12, lineHeight: 1.25 }}>
              No ads/cookies/IDs/fingerprinting.
            </p>
            <button
              type="button"
              onClick={() => { writeConsent('denied'); setConsent('denied'); }}
              style={{ border: 0, background: 'transparent', color: 'rgba(255,255,255,0.72)', fontSize: 12, minHeight: 44, padding: '4px 10px', cursor: 'pointer' }}
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => { writeConsent('granted'); setConsent('granted'); }}
              style={{ border: 0, borderRadius: 6, background: '#ffffff', color: '#0c0816', fontWeight: 700, fontSize: 12, minHeight: 44, padding: '4px 14px', cursor: 'pointer' }}
            >
              Allow
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
