'use client';

/**
 * /frameworks — browse the starting frameworks your project can be
 * built on. Each card shows what the scaffold ships with so you can
 * pick a baseline that matches the kind of app you want.
 *
 * Distinct from /themes (colors and fonts) and /skills (agent
 * knowledge). A framework is the EMPTY starting code; a skill is the
 * instruction the agent uses while building.
 */
import {
  Container,
  Title,
  Text,
  SimpleGrid,
  Card,
  Badge,
  Group,
  Stack,
  Button,
  Box,
} from '@mantine/core';
import {
  IconBrandReact,
  IconBrandNextjs,
  IconCode,
  IconArrowRight,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { CatalogCard } from '@/components/ui/CatalogCard';

import scaffolds from '@/lib/scaffolds.generated.json';

type Framework = {
  id: string;
  name: string;
  shortName: string;
  icon: typeof IconBrandReact;
  accent: string;
  description: string;
  best: string;
  ships: string[];
  tags: string[];
};

/**
 * Presentation for each app scaffold: icon, accent and marketing copy. The
 * LIST of scaffolds comes from lib/scaffolds.generated.json (written from the
 * manifests by scripts/generate-scaffold-catalog.mjs); a scaffold missing
 * from this table still renders from its manifest's label and routing text.
 */
const PRESENTATION: Record<string, Partial<Omit<Framework, 'id'>>> = {
  'scaffold-next': {
    name: 'Next.js',
    shortName: 'next',
    icon: IconBrandNextjs,
    accent: '#60a5fa',
    description: 'Production React with SSR, App Router, server actions, and Tailwind out of the box. The default for anything with multiple pages or that needs SEO.',
    best: 'Marketing sites, dashboards, SaaS, anything user-facing',
    ships: ['Next.js 15', 'React 19', 'Tailwind CSS', 'framer-motion', 'Radix UI primitives', 'lucide-react icons', 'clsx + tailwind-merge', 'zod'],
    tags: ['react', 'ssr', 'tailwind'],
  },
  'scaffold-react': {
    name: 'Vite + React',
    shortName: 'react',
    icon: IconBrandReact,
    accent: '#61dafb',
    description: 'A fast SPA with client-side routing. No SSR overhead. Pick this for apps that are mostly interactive (dashboards, tools, games) and don\'t need SEO.',
    best: 'Internal tools, dashboards, single-page apps, interactive demos',
    ships: ['React 19 (Vite)', 'Tailwind CSS', '@tanstack/react-router', 'lucide-react', 'Radix UI (subset)', 'clsx + tailwind-merge'],
    tags: ['react', 'spa', 'vite'],
  },
  'scaffold-vanilla-minimal': {
    name: 'Vanilla (Minimal)',
    shortName: 'vanilla-min',
    icon: IconCode,
    accent: '#f59e0b',
    description: 'A single index.html with inline <script> and <style>. No framework, no router, no design system, no npm dependencies. The fastest path for one-page anything.',
    best: 'Landing pages, calculators, single-purpose tools, embeds, demos',
    ships: ['One index.html', 'Inline JS/CSS', 'No build, no install'],
    tags: ['no-build', 'simple', 'single-page'],
  },
  'scaffold-vanilla': {
    name: 'Vanilla (SPA)',
    shortName: 'vanilla',
    icon: IconCode,
    accent: '#22c55e',
    description: 'A small vanilla SPA with primitives: hash router, reactive store, DOM helpers, design tokens. Still no framework — but more structure than the minimal scaffold.',
    best: 'Multi-page tools that do not need a framework, small dashboards',
    ships: ['Plain HTML5', 'Vanilla JS (ES modules)', 'Hash router + store', 'Design-token CSS', 'No build step'],
    tags: ['no-build', 'spa'],
  },
};

/** Cards are shown Next-first; the catalog order is the router's (vanilla-first). */
const DISPLAY_ORDER = ['scaffold-next', 'scaffold-react', 'scaffold-vanilla-minimal', 'scaffold-vanilla'];

const FRAMEWORKS: Framework[] = scaffolds
  .filter((entry) => entry.family === 'app')
  .map((entry): Framework => ({
    id: entry.id,
    name: entry.label,
    shortName: entry.id.replace(/^scaffold-/, ''),
    icon: IconCode,
    accent: '#94a3b8',
    description: entry.use,
    best: entry.use,
    ships: [entry.framework, entry.tier === 'bundled' ? 'npm install + build' : 'No build, no install'],
    tags: [entry.kind, entry.tier],
    ...PRESENTATION[entry.id],
  }))
  .sort((a, b) => {
    const ai = DISPLAY_ORDER.indexOf(a.id);
    const bi = DISPLAY_ORDER.indexOf(b.id);
    return (ai === -1 ? DISPLAY_ORDER.length : ai) - (bi === -1 ? DISPLAY_ORDER.length : bi);
  });

export default function FrameworksPage() {
  const router = useRouter();

  return (
    <>
    <Container size="xl" py="xl">
      <Stack gap="xl">
        <Box>
          <Title order={1}>Frameworks</Title>
          <Text c="dimmed" mt="xs" maw={680}>
            Pick the starting framework your project is built on. This is the empty code your build starts from —
            structurally distinct from <Text component="a" href="/skills" inherit c="blue.5" td="underline">Skills</Text> (agent knowledge).
          </Text>
        </Box>

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
          {FRAMEWORKS.map((fw) => {
            const Icon = fw.icon;
            return (
              <CatalogCard key={fw.id} accent={fw.accent}>
                <Stack gap="sm" h="100%">
                  <Group gap={12} align="center">
                    <Box
                      style={{
                        width: 46, height: 46, borderRadius: 12, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: `${fw.accent}1f`, border: `1px solid ${fw.accent}33`, color: fw.accent,
                      }}
                    >
                      <Icon size={26} stroke={1.6} />
                    </Box>
                    <Title order={3} size="h4">{fw.name}</Title>
                  </Group>
                  <Text size="sm" c="dimmed" style={{ lineHeight: 1.55 }}>
                    {fw.description}
                  </Text>
                  <Box>
                    <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={5} style={{ letterSpacing: '0.06em' }}>Best for</Text>
                    <Text size="sm">{fw.best}</Text>
                  </Box>
                  <Box>
                    <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={6} style={{ letterSpacing: '0.06em' }}>Ships with</Text>
                    <Group gap={6} wrap="wrap">
                      {fw.ships.map((d) => (
                        <Badge key={d} variant="default" color="gray" size="xs" radius="sm" tt="none">{d}</Badge>
                      ))}
                    </Group>
                  </Box>
                  <Group gap={6} wrap="wrap" mt={2}>
                    {fw.tags.map((t) => (
                      <Badge key={t} variant="light" size="xs" color="blue" radius="sm">{t}</Badge>
                    ))}
                  </Group>
                  <Button
                    radius="md"
                    rightSection={<IconArrowRight size={15} />}
                    onClick={() => router.push(`/workspace?scaffold=${encodeURIComponent(fw.id)}`)}
                    mt="auto"
                    style={{ background: 'linear-gradient(135deg, #3b82f6, #2563eb)', boxShadow: '0 8px 22px rgba(37,99,235,0.28)' }}
                  >
                    Start with {fw.shortName}
                  </Button>
                </Stack>
              </CatalogCard>
            );
          })}
        </SimpleGrid>

        <Card withBorder padding="md" radius="md" mt="md" style={{ borderStyle: 'dashed' }}>
          <Stack gap={4}>
            <Text size="sm" fw={600}>Not sure which to pick?</Text>
            <Text size="xs" c="dimmed">
              The default is <strong>Next.js</strong> — it works for almost everything. Pick <strong>Vite + React</strong> if you
              want a snappier SPA without SSR overhead. <strong>Vanilla</strong> is for one-page demos or learning.
              You can always change later by starting a new project.
            </Text>
          </Stack>
        </Card>
      </Stack>
    </Container>
    </>
  );
}
