'use client';

import { useState, useMemo } from 'react';
import {
  Container,
  Title,
  Text,
  SimpleGrid,
  Badge,
  Group,
  Stack,
  Box,
  SegmentedControl,
  TextInput,
} from '@mantine/core';
import { IconArrowRight, IconSearch, IconSparkles, IconWand } from '@tabler/icons-react';
import Link from 'next/link';
import { CatalogCard } from '@/components/ui/CatalogCard';

const SURFACE_ACCENT: Record<SkillSummary['surface'], string> = {
  starter: '#3b82f6',
  implicit: '#8b5cf6',
};

type SkillSummary = {
  slug: string;
  name: string;
  description: string;
  surface: 'starter' | 'implicit';
  scaffolds: string[];
  verifiedDeps?: string[];
  source?: string;
};

const SURFACE_LABEL: Record<SkillSummary['surface'], string> = {
  starter: 'Starter',
  implicit: 'Auto-load',
};

const SURFACE_ICON: Record<SkillSummary['surface'], typeof IconSparkles> = {
  starter: IconSparkles,
  implicit: IconWand,
};

export function SkillsCatalog({ skills }: { skills: SkillSummary[] }) {
  const [surfaceFilter, setSurfaceFilter] = useState<'all' | 'starter' | 'implicit'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    return skills.filter(s => {
      if (surfaceFilter !== 'all' && s.surface !== surfaceFilter) return false;
      if (query) {
        const q = query.toLowerCase();
        if (!s.name.toLowerCase().includes(q) && !s.description.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [skills, surfaceFilter, query]);

  return (
    <>
    <Container size="xl" py="xl">
      <Stack gap="xl">
        <Box>
          <Title order={1}>Skills</Title>
          <Text c="dimmed" mt="xs" maw={720}>
            A skill is a small instruction set that shapes how a Codebase build looks, behaves, or is structured.
            Starter skills appear as one-click chips in the workspace. Auto-load skills attach themselves to relevant prompts.
          </Text>
        </Box>

        <Group justify="space-between" wrap="wrap" gap="md">
          <SegmentedControl
            value={surfaceFilter}
            onChange={(v) => setSurfaceFilter(v as typeof surfaceFilter)}
            data={[
              { label: `All (${skills.length})`, value: 'all' },
              { label: `Starter (${skills.filter(s => s.surface === 'starter').length})`, value: 'starter' },
              { label: `Auto-load (${skills.filter(s => s.surface === 'implicit').length})`, value: 'implicit' },
            ]}
          />
          <TextInput
            placeholder="Search skills…"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            w={320}
          />
        </Group>

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
          {filtered.map(skill => {
            const Icon = SURFACE_ICON[skill.surface];
            const accent = SURFACE_ACCENT[skill.surface];
            return (
              <Link
                key={skill.slug}
                href={`/skills/${skill.slug}`}
                style={{ textDecoration: 'none', color: 'inherit', display: 'block', height: '100%' }}
              >
              <CatalogCard accent={accent}>
                <Stack gap="sm" h="100%">
                  <Group gap="xs" justify="space-between" wrap="nowrap" align="flex-start">
                    <Group gap={10} wrap="nowrap">
                      <Box
                        style={{
                          width: 38, height: 38, borderRadius: 10, flexShrink: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: `${accent}1f`, border: `1px solid ${accent}33`, color: accent,
                        }}
                      >
                        <Icon size={20} stroke={1.6} />
                      </Box>
                      <Text fw={650} fz="md" style={{ lineHeight: 1.25 }}>{skill.name}</Text>
                    </Group>
                    <Badge variant="light" size="sm" color={skill.surface === 'starter' ? 'blue' : 'violet'} radius="sm">
                      {SURFACE_LABEL[skill.surface]}
                    </Badge>
                  </Group>
                  <Text size="sm" c="dimmed" lineClamp={4} style={{ lineHeight: 1.55 }}>
                    {skill.description}
                  </Text>
                  {skill.scaffolds.length > 0 && (
                    <Group gap={6} wrap="wrap">
                      {skill.scaffolds.map(s => (
                        <Badge key={s} variant="default" size="xs" radius="sm" tt="none">
                          {s.replace('scaffold-', '')}
                        </Badge>
                      ))}
                    </Group>
                  )}
                  <Box mt="auto" pt={4}>
                    {skill.source && (
                      <Text size="xs" c="dimmed" style={{ opacity: 0.75 }}>
                        Adapted from {skill.source}
                      </Text>
                    )}
                    <Group gap={6} mt={8} wrap="nowrap" style={{ color: accent }}>
                      <Text size="xs" fw={600}>Read instructions</Text>
                      <IconArrowRight size={14} stroke={2} />
                    </Group>
                  </Box>
                </Stack>
              </CatalogCard>
              </Link>
            );
          })}
        </SimpleGrid>

        {filtered.length === 0 && (
          <Box ta="center" py="xl">
            <Text c="dimmed">No skills match those filters.</Text>
          </Box>
        )}
      </Stack>
    </Container>
    </>
  );
}
