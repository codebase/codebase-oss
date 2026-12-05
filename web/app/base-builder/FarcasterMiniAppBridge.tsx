"use client";

import { useEffect } from "react";

const FARCASTER_HOST = (
  process.env.NEXT_PUBLIC_FARCASTER_BASE_BUILDER_HOST || "base.codebase.design"
).trim().toLowerCase();

/**
 * Keep Farcaster's host protocol out of the standard Base web-app path. The
 * query marker exists for Farcaster developer-tool previews before DNS cutover.
 */
export function FarcasterMiniAppBridge() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const isFarcasterLaunch = window.location.hostname.toLowerCase() === FARCASTER_HOST
      || url.searchParams.get("miniApp") === "true";
    if (!isFarcasterLaunch) return;

    let active = true;
    void import("@farcaster/miniapp-sdk")
      .then(({ sdk }) => active ? sdk.actions.ready() : undefined)
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  return null;
}
