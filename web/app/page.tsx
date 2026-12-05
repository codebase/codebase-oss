import type { Metadata } from 'next';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { Hero } from '@/components/landing/Hero';
import { LogoCloud } from '@/components/landing/LogoCloud';
import { Features } from '@/components/landing/Features';
import { OnBase } from '@/components/landing/OnBase';
import { TechStack } from '@/components/landing/TechStack';
import { Highlights } from '@/components/landing/Testimonials';
import { CTA } from '@/components/landing/CTA';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { JsonLd } from '@/components/seo/JsonLd';
import { webApplication } from '@/lib/seo/jsonld';
import './(app)/(shell)/create/create.css';

const d = routeDescriptions['/']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/',
  category: d.category,
  keywords: d.keywords,
  suppressSuffix: true,
});

export default async function Home() {
  // Always serve the marketing landing page on /. Previously we redirected
  // signed-in users to /workspace, but that meant clicking the "Home" link
  // bounced you into a fresh project every time. Keep the landing
  // discoverable for everyone — the sidebar Build button is the explicit
  // path into the workspace.
  return (
    <MarketingLayout>
      <JsonLd id="codebase-webapp" schemas={webApplication()} />
      <Hero />
      <LogoCloud />
      <Features />
      <OnBase />
      <TechStack />
      <Highlights />
      <CTA />
    </MarketingLayout>
  );
}
