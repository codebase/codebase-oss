import { autoBuildStats, fetchModelUsage } from '@/lib/modelUsage';
import { PricingPageClient } from './PricingPageClient';

// Build counts on this page are derived from Codebase Auto's measured cost
// per build, read at request time. When the backend cannot answer, the
// client renders a link to /models in place of every count.
export default async function PricingPage() {
  const autoBuild = autoBuildStats(await fetchModelUsage());
  return <PricingPageClient autoBuild={autoBuild} />;
}
