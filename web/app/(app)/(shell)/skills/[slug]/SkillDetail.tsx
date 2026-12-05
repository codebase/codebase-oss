'use client';

import {
  Anchor,
  Badge,
  Box,
  Container,
  CopyButton,
  Divider,
  Group,
  Paper,
  Stack,
  Tabs,
  Text,
  Title,
  Tooltip,
  ActionIcon,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconCheck,
  IconCode,
  IconCopy,
  IconFileText,
  IconSparkles,
  IconWand,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useState } from 'react';
import { CodeSurface, SkillInstructions } from './SkillInstructions';

export type SkillDetailProps = {
  slug: string;
  name: string;
  description: string;
  surface: 'starter' | 'implicit';
  scaffolds: string[];
  verifiedDeps?: string[];
  source?: string;
  starterPrompts?: string[];
  requiredEnvVars?: string[];
  body: string;
  raw: string;
};

const SURFACE_ACCENT: Record<SkillDetailProps['surface'], string> = {
  starter: '#3b82f6',
  implicit: '#8b5cf6',
};

const SURFACE_LABEL: Record<SkillDetailProps['surface'], string> = {
  starter: 'Starter',
  implicit: 'Auto-load',
};

const SURFACE_BLURB: Record<SkillDetailProps['surface'], string> = {
  starter: 'Appears as a one-click chip in the workspace.',
  implicit: 'Attaches itself automatically when a prompt matches.',
};

const SURFACE_ICON: Record<SkillDetailProps['surface'], typeof IconSparkles> = {
  starter: IconSparkles,
  implicit: IconWand,
};

export function SkillDetail({ skill }: { skill: SkillDetailProps }) {
  const [tab, setTab] = useState<string | null>('rendered');
  const accent = SURFACE_ACCENT[skill.surface];
  const Icon = SURFACE_ICON[skill.surface];

  // CSS light-dark() rather than a colour-scheme boolean, matching CatalogCard:
  // the JS hook only resolves after hydration, so these panels rendered their
  // dark surface under a light scheme.
  const border = 'light-dark(rgba(15,23,42,0.10), rgba(255,255,255,0.08))';
  const panelBg = 'light-dark(linear-gradient(160deg, #ffffff 0%, #f6f8fc 100%), linear-gradient(160deg, rgba(30,34,48,0.55) 0%, rgba(13,15,23,0.6) 100%))';

  const facts: { label: string; values: string[] }[] = [
    { label: 'Scaffolds', values: skill.scaffolds.map(s => s.replace('scaffold-', '')) },
    { label: 'Verified dependencies', values: skill.verifiedDeps ?? [] },
    { label: 'Required env vars', values: skill.requiredEnvVars ?? [] },
  ].filter(f => f.values.length > 0);

  return (
    <>
      <Container size="md" py="xl">
        <Stack gap="xl">
          <Box>
            <Anchor
              component={Link}
              href="/skills"
              c="dimmed"
              fz="sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <IconArrowLeft size={15} stroke={1.8} />
              All skills
            </Anchor>
          </Box>

          <Group gap="md" wrap="nowrap" align="flex-start">
            <Box
              style={{
                width: 52, height: 52, borderRadius: 13, flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: `${accent}1f`, border: `1px solid ${accent}33`, color: accent,
              }}
            >
              <Icon size={26} stroke={1.6} />
            </Box>
            <Stack gap={6}>
              <Group gap="sm" wrap="wrap" align="center">
                <Title order={1} fz={30} style={{ lineHeight: 1.2 }}>{skill.name}</Title>
                <Badge
                  variant="light"
                  size="sm"
                  radius="sm"
                  color={skill.surface === 'starter' ? 'blue' : 'violet'}
                >
                  {SURFACE_LABEL[skill.surface]}
                </Badge>
              </Group>
              <Text size="sm" c="dimmed">{SURFACE_BLURB[skill.surface]}</Text>
            </Stack>
          </Group>

          <Text style={{ lineHeight: 1.7 }}>{skill.description}</Text>

          {(facts.length > 0 || skill.source) && (
            <Paper radius={14} p="lg" style={{ border: `1px solid ${border}`, background: panelBg }}>
              <Stack gap="md">
                {facts.map(fact => (
                  <Box key={fact.label}>
                    <Text size="xs" fw={650} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.05em' }}>
                      {fact.label}
                    </Text>
                    <Group gap={6} mt={8} wrap="wrap">
                      {fact.values.map(v => (
                        <Badge key={v} variant="default" size="sm" radius="sm" tt="none">{v}</Badge>
                      ))}
                    </Group>
                  </Box>
                ))}
                {skill.source && (
                  <Box>
                    <Text size="xs" fw={650} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.05em' }}>
                      Source
                    </Text>
                    <Text size="sm" mt={6}>Adapted from {skill.source}</Text>
                  </Box>
                )}
              </Stack>
            </Paper>
          )}

          {skill.starterPrompts && skill.starterPrompts.length > 0 && (
            <Box>
              <Title order={3} fz="lg" mb="xs">Example prompts</Title>
              <Text size="sm" c="dimmed" mb="md">
                Prompts this skill is written to handle. Copy one into the workspace to try it.
              </Text>
              <Stack gap="xs">
                {skill.starterPrompts.map(prompt => (
                  <Paper
                    key={prompt}
                    radius={10}
                    p="sm"
                    style={{ border: `1px solid ${border}`, background: panelBg }}
                  >
                    <Group gap="sm" wrap="nowrap" align="flex-start" justify="space-between">
                      <Text size="sm" style={{ lineHeight: 1.6 }}>{prompt}</Text>
                      <CopyButton value={prompt}>
                        {({ copied, copy }) => (
                          <Tooltip label={copied ? 'Copied' : 'Copy prompt'} withArrow position="left">
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color={copied ? 'teal' : 'gray'}
                              onClick={copy}
                              aria-label={copied ? 'Prompt copied' : 'Copy prompt'}
                            >
                              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                            </ActionIcon>
                          </Tooltip>
                        )}
                      </CopyButton>
                    </Group>
                  </Paper>
                ))}
              </Stack>
            </Box>
          )}

          <Divider />

          <Box>
            <Title order={2} fz="xl" mb={4}>Instructions</Title>
            <Text size="sm" c="dimmed">
              The full instruction set the agent receives when this skill is active.
            </Text>

            {/* keepMounted=false so the inactive panel is absent from the DOM.
                Otherwise the prerendered HTML carries the whole SKILL.md twice
                — once as prose, once as raw — and tokenizes it on every load
                for the majority of readers who never open the raw tab. */}
            <Tabs value={tab} onChange={setTab} mt="lg" color={accent} keepMounted={false}>
              <Group justify="space-between" align="center" wrap="nowrap" gap="sm">
                <Tabs.List style={{ flex: 1 }}>
                  <Tabs.Tab value="rendered" leftSection={<IconFileText size={15} stroke={1.7} />}>
                    Rendered
                  </Tabs.Tab>
                  <Tabs.Tab value="raw" leftSection={<IconCode size={15} stroke={1.7} />}>
                    Raw
                  </Tabs.Tab>
                </Tabs.List>
                <CopyButton value={skill.raw}>
                  {({ copied, copy }) => (
                    <Tooltip label={copied ? 'Copied' : 'Copy raw SKILL.md'} withArrow position="left">
                      <ActionIcon
                        variant="subtle"
                        color={copied ? 'teal' : 'gray'}
                        onClick={copy}
                        aria-label={copied ? 'Raw SKILL.md copied' : 'Copy raw SKILL.md'}
                      >
                        {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                      </ActionIcon>
                    </Tooltip>
                  )}
                </CopyButton>
              </Group>

              <Tabs.Panel value="rendered">
                <SkillInstructions body={skill.body} />
              </Tabs.Panel>

              <Tabs.Panel value="raw">
                <CodeSurface
                  code={skill.raw}
                  language="markdown"
                  showLineNumbers
                  maxHeight="70vh"
                  hideCopy
                />
              </Tabs.Panel>
            </Tabs>
          </Box>
        </Stack>
      </Container>
    </>
  );
}
