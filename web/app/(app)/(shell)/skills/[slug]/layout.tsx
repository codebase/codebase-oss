import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';
import { getSkillBySlug } from '@/lib/skills/loader';

const parent = routeDescriptions['/skills']!;

// Skill descriptions are written as agent-matching triggers and run long;
// meta descriptions get clipped by search engines well before that.
function clip(text: string, max = 155): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max).trimEnd().replace(/[,;:.\s]+$/, '')}…`;
}

export async function generateMetadata(
  { params }: { params: Promise<{ slug: string }> },
): Promise<Metadata> {
  const { slug } = await params;
  const skill = getSkillBySlug(slug);

  if (!skill) {
    return buildMetadata({
      title: 'Skill not found',
      description: 'This skill does not exist in the Codebase catalog.',
      pathname: `/skills/${slug}`,
      category: parent.category,
      robots: false,
    });
  }

  return buildMetadata({
    title: `${skill.name} skill`,
    description: clip(skill.description),
    pathname: `/skills/${slug}`,
    category: parent.category,
    keywords: [skill.name, ...(parent.keywords ?? [])],
  });
}

export default async function SkillDetailLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const skill = getSkillBySlug(slug);

  return (
    <>
      {skill && (
        <JsonLd
          id="skill-breadcrumbs"
          schemas={breadcrumbList([
            { name: 'Home', href: '/' },
            { name: parent.title, href: '/skills' },
            { name: skill.name, href: `/skills/${slug}` },
          ])}
        />
      )}
      {children}
    </>
  );
}
