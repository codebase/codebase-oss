'use client';

import { useEffect, useRef } from 'react';
import { useSession } from 'next-auth/react';

const REFERRALS_API_BASE = '/api/referrals';
const AFFILIATE_ENABLED = process.env.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true';

/**
 * Two responsibilities:
 * 1. Fire a VTC (view-through click) when an anonymous visitor has a referral cookie.
 * 2. Drain the referral cookie into signup attribution when the user is logged in.
 *
 * Place this hook in a layout that renders on every page (e.g. root layout).
 * Both actions are idempotent — safe to re-fire on every navigation.
 */
export function useReferralTracker() {
  const { data: session, status } = useSession();
  const clickFired = useRef(false);
  const attributionFired = useRef(false);

  // 1. VTC tracking — fires once per page load for anyone with the cookie
  useEffect(() => {
    if (!AFFILIATE_ENABLED) return;
    if (clickFired.current) return;
    clickFired.current = true;
    trackReferralClick().catch(() => {});
  }, []);

  // 2. Post-login attribution — fires once when session becomes authenticated
  useEffect(() => {
    if (!AFFILIATE_ENABLED) return;
    if (attributionFired.current || status !== 'authenticated' || !session?.user) return;
    attributionFired.current = true;
    attributeSignup().catch(() => {});
  }, [status, session]);
}

async function trackReferralClick() {
  const codeRes = await fetch(`${REFERRALS_API_BASE}/me/pending-ref`, {
    credentials: 'include',
  });
  if (!codeRes.ok) return;

  const { code } = await codeRes.json();
  if (!code) return;

  await fetch(`${REFERRALS_API_BASE}/track/click`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ code }),
  });
}

async function attributeSignup() {
  await fetch(`${REFERRALS_API_BASE}/attribute-signup`, {
    method: 'POST',
    credentials: 'include',
  });
}
