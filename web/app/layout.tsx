import '@mantine/core/styles.css';
import '@mantine/spotlight/styles.css';
import '@mantine/notifications/styles.css';
import '../styles/globals.css';
import '../styles/easy-mode.css';
import '../styles/plan-renderer.css';
import '../styles/visual-edit-toolbar.css';

import type { Metadata, Viewport } from 'next';
import { Suspense } from 'react';
import { ColorSchemeScript, DirectionProvider, MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { getDirection, type SupportedLocale } from '@/i18n/config';
import { ThemedNotifications } from '@/components/layout/ThemedNotifications';
import { theme } from '@/lib/theme';
import { silkscreen } from '@/lib/fonts';
import { SessionProvider } from 'next-auth/react';
import { ConvexClientProvider } from '@/components/providers/ConvexClientProvider';
import { TRPCProvider } from '@/components/providers/TRPCProvider';
import { StagingBanner } from '@/components/StagingBanner';
import { DebugPanel } from '@/components/debug/DebugPanel';
import { ReferralTracker } from '@/components/providers/ReferralTracker';
import { ViewOverrideProvider } from '@/components/providers/ViewOverrideProvider';
import { DesignSystemInit } from '@/components/providers/DesignSystemInit';
import { ChunkLoadRecovery } from '@/components/providers/ChunkLoadRecovery';
import { PlatformClass } from '@/components/providers/PlatformClass';
import { ConsentGatedAnalytics } from '@/components/providers/ConsentGatedAnalytics';
import { buildMetadata } from '@/lib/seo/metadata';
import { organization, website } from '@/lib/seo/jsonld';
import { getBaseUrl } from '@/lib/seo/defaults';
import { JsonLd } from '@/components/seo/JsonLd';
import { SkipLink } from '@/components/seo/SkipLink';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0816' },
  ],
};

// Root metadata is derived through buildMetadata so every page inherits the
// same canonical, hreflang, OG, and Twitter shapes. Per-page layouts extend
// the base by exporting their own metadata; Next.js deep-merges.
export const metadata: Metadata = {
  ...buildMetadata({
    title: 'Codebase — AI App Builder',
    description:
      'Build anything. Own everything. Describe an app, watch the AI build it live, then download the source. Open-source CLI. No training on your code.',
    pathname: '/',
    category: 'marketing',
    suppressSuffix: true,
  }),
  metadataBase: new URL(getBaseUrl()),
  icons: { icon: '/favicon.svg', apple: '/icon-192.png' },
  // `app/manifest.ts` emits /manifest.webmanifest. Referencing it here lets
  // the generated <link rel="manifest"> point at the typed manifest source.
  manifest: '/manifest.webmanifest',
  applicationName: 'Codebase',
  authors: [{ name: 'Codebase Design', url: 'https://codebase.design' }],
  creator: 'Codebase Design',
  publisher: 'Codebase Design',
  referrer: 'origin-when-cross-origin',
  formatDetection: { email: false, telephone: false, address: false },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Resolved by next-intl from the NEXT_LOCALE cookie or Accept-Language
  // header. Drives <html lang> for screen readers + SEO and seeds the
  // client provider so useTranslations works without prop drilling.
  const locale = await getLocale();
  const messages = await getMessages();
  // Drives <html dir> and Mantine's DirectionProvider together so RTL
  // locales (ar, plus future fa/he/ur) flip layout, scrollbars, and
  // component anchors atomically — no FOUC or split-direction widgets.
  const dir = getDirection(locale as SupportedLocale);

  return (
    <html lang={locale} dir={dir} className={silkscreen.variable} suppressHydrationWarning>
      <head>
        <meta name="base:app_id" content="6a58f8361d1438d1acdebdd7" />
        <ColorSchemeScript defaultColorScheme="dark" />
      </head>
      <body suppressHydrationWarning>
        <PlatformClass />
        <SkipLink />
        <JsonLd id="codebase-organization" schemas={organization()} />
        <JsonLd id="codebase-website" schemas={website()} />
        <NextIntlClientProvider locale={locale} messages={messages}>
          <SessionProvider>
            <ConvexClientProvider>
              <TRPCProvider>
                <DirectionProvider initialDirection={dir} detectDirection={false}>
                  <MantineProvider theme={theme} defaultColorScheme="dark">
                    <ViewOverrideProvider>
                      <DesignSystemInit />
                      <ChunkLoadRecovery />
                      <ThemedNotifications />
                      <StagingBanner />
                      <ReferralTracker />
                      <Suspense fallback={null}>
                        <ConsentGatedAnalytics />
                      </Suspense>
                      {children}
                      <DebugPanel />
                    </ViewOverrideProvider>
                  </MantineProvider>
                </DirectionProvider>
              </TRPCProvider>
            </ConvexClientProvider>
          </SessionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
