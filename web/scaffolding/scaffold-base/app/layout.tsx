import type { Metadata, Viewport } from "next";

import "./globals.css";
import { Providers } from "./providers";
import { MiniAppReady } from "./MiniAppReady";
import { APP_NAME, APP_URL, miniAppConfig, miniAppEmbedMeta } from "@/lib/miniapp";

const DESCRIPTION =
  "A standard web app wired to Base. Connect a wallet and act onchain, with no keys ever held by the app.";

// `other` carries the fc:miniapp / fc:frame embed from lib/miniapp.ts so a
// shared link opens as a mini app in Farcaster clients. Keep it when you edit
// the title or description.
export const metadata: Metadata = {
  title: APP_NAME,
  description: DESCRIPTION,
  metadataBase: new URL(APP_URL),
  openGraph: {
    title: APP_NAME,
    description: DESCRIPTION,
    url: APP_URL,
    images: [{ url: miniAppConfig.imageUrl, width: 1200, height: 800 }],
  },
  other: miniAppEmbedMeta(),
};

// viewport-fit=cover lets the shell extend under notches and home indicators
// inside the Base App and Farcaster clients; globals.css pads the shell with
// env(safe-area-inset-*) so content never sits beneath them.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#08090b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <MiniAppReady />
          {children}
        </Providers>
      </body>
    </html>
  );
}
