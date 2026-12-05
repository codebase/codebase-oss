import type { MetadataRoute } from 'next';
import { getBaseUrl } from '@/lib/seo/defaults';
import { TEMPLATES } from '@/app/(app)/(shell)/templates/templateData';
import { loadSkills } from '@/lib/skills/loader';

export const dynamic = 'force-static';
export const revalidate = 3600;

interface StaticEntry {
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}

const STATIC_ROUTES: StaticEntry[] = [
  { path: '/',              changeFrequency: 'weekly',  priority: 1.0 },
  { path: '/ai-website-builder', changeFrequency: 'monthly', priority: 0.9 },
  { path: '/ai-app-builder',     changeFrequency: 'monthly', priority: 0.9 },
  { path: '/docs',          changeFrequency: 'monthly', priority: 0.8 },
  { path: '/changelog',     changeFrequency: 'weekly',  priority: 0.5 },
  { path: '/waitlist',      changeFrequency: 'monthly', priority: 0.7 },
  { path: '/pricing',        changeFrequency: 'monthly', priority: 0.9 },
  { path: '/gallery',        changeFrequency: 'daily',   priority: 0.9 },
  { path: '/templates',      changeFrequency: 'weekly',  priority: 0.9 },
  { path: '/frameworks',     changeFrequency: 'monthly', priority: 0.7 },
  { path: '/skills',         changeFrequency: 'weekly',  priority: 0.8 },
  { path: '/agents',         changeFrequency: 'monthly', priority: 0.7 },
  { path: '/proof',          changeFrequency: 'weekly',  priority: 0.7 },
  { path: '/models',         changeFrequency: 'weekly',  priority: 0.7 },
  { path: '/base-builder',   changeFrequency: 'weekly',  priority: 0.8 },
  { path: '/downloads',      changeFrequency: 'monthly', priority: 0.6 },
  { path: '/referrals',      changeFrequency: 'monthly', priority: 0.5 },
  { path: '/security',       changeFrequency: 'yearly',  priority: 0.3 },
  { path: '/terms',          changeFrequency: 'yearly',  priority: 0.3 },
  { path: '/privacy',        changeFrequency: 'yearly',  priority: 0.3 },
  { path: '/dpa',            changeFrequency: 'yearly',  priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getBaseUrl();
  const now = new Date();

  const staticEntries = STATIC_ROUTES.map((entry) => ({
    url: `${base}${entry.path === '/' ? '' : entry.path}`,
    lastModified: now,
    changeFrequency: entry.changeFrequency,
    priority: entry.priority,
  }));

  const templateEntries = TEMPLATES.map((template) => ({
    url: `${base}/templates/${template.slug}`,
    lastModified: now,
    changeFrequency: 'weekly' as const,
    priority: template.featured ? 0.75 : 0.65,
  }));

  const skillEntries = loadSkills().map((skill) => ({
    url: `${base}/skills/${skill.slug}`,
    lastModified: now,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }));

  return [...staticEntries, ...templateEntries, ...skillEntries];
}
