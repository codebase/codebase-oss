import type { Metadata } from 'next';
import {
  Badge,
  Box,
  Button,
  Container,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  IconApi,
  IconArrowRight,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconRocket,
} from '@tabler/icons-react';
import Link from 'next/link';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { CatalogCard } from '@/components/ui/CatalogCard';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList, faqPage } from '@/lib/seo/jsonld';

const d = routeDescriptions['/ai-app-builder']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/ai-app-builder',
  category: d.category,
  keywords: d.keywords,
});

const workflow = [
  {
    title: 'Web',
    icon: IconDeviceDesktop,
    accent: '#3b82f6',
    detail:
      'Describe your app and the AI builds a full web application — pages, components, data, and auth — as real production code with a live preview while it works.',
  },
  {
    title: 'Mobile',
    icon: IconDeviceMobile,
    accent: '#06b6d4',
    detail:
      'The same project carries to iOS and Android through native client packaging, so one build serves the browser and the app stores without a second codebase.',
  },
  {
    title: 'API',
    icon: IconApi,
    accent: '#f59e0b',
    detail:
      'Drive builds, manage projects, and wire Codebase into your own tools with API keys or OAuth. The same public API powers the desktop and mobile clients.',
  },
  {
    title: 'Deploy',
    icon: IconRocket,
    accent: '#22c55e',
    detail:
      'Publish to a live URL straight from the workspace, roll back to the last good version when needed, and download the full source at any time. You own the result.',
  },
];

const faqs = [
  {
    question: 'What is an AI app builder?',
    answer:
      'An AI app builder turns a plain-language description into a working application. You describe the app, the AI writes real code — frontend, backend, and data — and you iterate with follow-up instructions until it does what you want.',
  },
  {
    question: 'What kinds of apps can I build?',
    answer:
      'Web apps of any shape: SaaS tools, dashboards, e-commerce, portfolios, AI chat apps, games, and internal tools. Projects can also be packaged as desktop and mobile clients, and everything is driveable over the API.',
  },
  {
    question: 'Do I own the apps I build?',
    answer:
      'Yes. Every project is a real codebase you can download, self-host, or extend with any developer. Codebase is open source, runs on open-weight models, and does not train on your code.',
  },
  {
    question: 'How do I deploy an app?',
    answer:
      'Publish from the workspace to a live URL once a build succeeds. Version history and last-good rollback stay available, and you can export the source to host anywhere else.',
  },
  {
    question: 'How do I start my first build?',
    answer:
      'Open the workspace, describe the app you want, and watch the AI build it live. Starting from a template or framework scaffold gets you to a working app even faster.',
  },
];

export default function AiAppBuilderPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="ai-app-builder-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'AI App Builder', href: '/ai-app-builder' },
        ])}
      />
      <JsonLd id="ai-app-builder-faq" schemas={faqPage(faqs)} />

      <Box component="section" py={72}>
        <Container size="lg">
          <Stack gap={56}>
            <Stack gap="sm" maw={820}>
              <Badge variant="light" color="blue" size="lg">
                AI app builder
              </Badge>
              <Title order={1} size={48}>
                Build full apps with AI — web, mobile, API, and deploy
              </Title>
              <Text size="lg" c="dimmed" style={{ lineHeight: 1.6 }}>
                Describe an app and watch the AI build it live as real code.
                Ship it to the web, package it for mobile, drive it over the
                API, and deploy from the same workspace — then download the
                source, because it is yours.
              </Text>
              <Group gap="sm" mt="xs">
                <Button
                  component={Link}
                  href="/workspace"
                  size="lg"
                  radius="xl"
                  rightSection={<IconArrowRight size={18} />}
                >
                  Start your first build
                </Button>
              </Group>
            </Stack>

            <Stack gap="lg">
              <Title order={2} size={32}>
                One workflow from idea to production
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
                {workflow.map(({ title, icon: Icon, accent, detail }) => (
                  <CatalogCard key={title} accent={accent}>
                    <Group gap={12} mb="sm" wrap="nowrap">
                      <Box
                        style={{
                          width: 40, height: 40, borderRadius: 11, flexShrink: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: `${accent}1f`, border: `1px solid ${accent}33`, color: accent,
                        }}
                      >
                        <Icon size={20} stroke={1.6} />
                      </Box>
                      <Title order={3} size={20}>
                        {title}
                      </Title>
                    </Group>
                    <Text size="sm" c="dimmed" style={{ lineHeight: 1.55 }}>
                      {detail}
                    </Text>
                  </CatalogCard>
                ))}
              </SimpleGrid>
            </Stack>


            <Stack gap="lg">
              <Title order={2} size={32}>
                Frequently asked questions
              </Title>
              <Stack gap="md" maw={820}>
                {faqs.map((faq) => (
                  <Box key={faq.question}>
                    <Title order={3} size={18} mb={6}>
                      {faq.question}
                    </Title>
                    <Text size="sm" c="dimmed" style={{ lineHeight: 1.6 }}>
                      {faq.answer}
                    </Text>
                  </Box>
                ))}
              </Stack>
            </Stack>

            <Stack gap="md" align="center">
              <Title order={2} size={32} ta="center">
                Your first build is one description away
              </Title>
              <Group gap="sm">
                <Button
                  component={Link}
                  href="/workspace"
                  size="lg"
                  radius="xl"
                  rightSection={<IconArrowRight size={18} />}
                >
                  Start your first build
                </Button>
              </Group>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}
