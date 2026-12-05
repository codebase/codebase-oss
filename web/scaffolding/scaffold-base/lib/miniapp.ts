/**
 * Mini-app embed config — the one place that decides how this app looks when
 * its URL is shared in a Farcaster client (the `fc:miniapp` / `fc:frame` meta
 * tags in app/layout.tsx) and what the host shows while it loads.
 *
 * Server-safe: no SDK import, so app/layout.tsx can build its metadata here.
 * The domain manifest (/.well-known/farcaster.json) is NOT in this project:
 * Codebase generates it for the live domain at publish time.
 *
 * NEXT_PUBLIC_URL is the public origin. Codebase sets it to the published
 * site for production builds; previews fall back to localhost, where the
 * embed is not used anyway.
 */
export const APP_NAME = (process.env.NEXT_PUBLIC_APP_NAME || "Base App").slice(0, 32);

export const APP_URL = (process.env.NEXT_PUBLIC_URL || "http://localhost:3000").replace(/\/+$/, "");

/** Matches --bg in app/globals.css so the splash blends into the shell. */
export const SPLASH_BACKGROUND_COLOR = "#08090b";

export const miniAppConfig = {
  name: APP_NAME,
  url: APP_URL,
  /** 3:2 image behind the launch button. Drop your own PNG at public/embed.png; Codebase generates one at publish otherwise. */
  imageUrl: `${APP_URL}/embed.png`,
  /** ≤ 32 characters. */
  buttonTitle: `Open ${APP_NAME}`.slice(0, 32),
  /** 200×200 splash icon; generated at publish unless public/splash.png exists. */
  splashImageUrl: `${APP_URL}/splash.png`,
  splashBackgroundColor: SPLASH_BACKGROUND_COLOR,
};

/** The embed object a Farcaster client reads from the `fc:miniapp` meta tag. */
export function miniAppEmbed() {
  return {
    version: "1",
    imageUrl: miniAppConfig.imageUrl,
    button: {
      title: miniAppConfig.buttonTitle,
      action: {
        type: "launch_frame",
        name: miniAppConfig.name,
        url: miniAppConfig.url,
        splashImageUrl: miniAppConfig.splashImageUrl,
        splashBackgroundColor: miniAppConfig.splashBackgroundColor,
      },
    },
  };
}

/** `other` entries for Next metadata: `fc:miniapp` plus the legacy `fc:frame` twin. */
export function miniAppEmbedMeta(): Record<string, string> {
  const json = JSON.stringify(miniAppEmbed());
  return { "fc:miniapp": json, "fc:frame": json };
}
