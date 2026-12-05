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
  IconArrowRight,
  IconBrandGithub,
  IconCloudUpload,
  IconCode,
  IconEye,
  IconLock,
  IconMessage2,
  IconPalette,
} from '@tabler/icons-react';
import Link from 'next/link';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { CatalogCard } from '@/components/ui/CatalogCard';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList, faqPage } from '@/lib/seo/jsonld';

const d = routeDescriptions['/ai-website-builder']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/ai-website-builder',
  category: d.category,
  keywords: d.keywords,
});

const steps = [
  {
    title: 'Describe your website',
    icon: IconMessage2,
    accent: '#3b82f6',
    detail:
      'Tell the AI what you need in plain language — a landing page, a portfolio, a storefront. No drag-and-drop grid, no theme marketplace maze.',
  },
  {
    title: 'Watch it build live',
    icon: IconEye,
    accent: '#06b6d4',
    detail:
      'The AI writes real production code in front of you — pages, styles, components — with a live preview that updates as it works.',
  },
  {
    title: 'Publish and own the source',
    icon: IconCloudUpload,
    accent: '#8b5cf6',
    detail:
      'Publish to a live URL when it looks right, then download the full source. Your website is a real codebase you own, not a subscription hostage.',
  },
];

const advantages = [
  {
    title: 'You own the code',
    icon: IconCode,
    accent: '#22c55e',
    detail:
      'Every site is a real, exportable codebase. Take it to any host, hand it to any developer, or keep building on Codebase — your call.',
  },
  {
    title: 'Open-source CLI, open weights',
    icon: IconBrandGithub,
    accent: '#f59e0b',
    detail:
      'The Codebase CLI is open source, and the model picker includes open-weight options. Exported websites stay standard, portable code.',
  },
  {
    title: 'Your code stays yours',
    icon: IconLock,
    accent: '#ec4899',
    detail:
      'We do not harvest your content or train on your code. What you build stays yours.',
  },
  {
    title: 'Design systems built in',
    icon: IconPalette,
    accent: '#3b82f6',
    detail:
      'Start from curated design systems and themes — typography, color, and motion that look professional without a designer on payroll.',
  },
];

const faqs = [
  {
    question: 'What is an AI website builder?',
    answer:
      'An AI website builder turns a written description into a working website. Instead of arranging blocks in a visual editor, you describe the site you want and the AI writes the actual code — pages, styling, and content structure — which you can then refine with follow-up instructions.',
  },
  {
    question: 'How is Codebase different from Wix, Squarespace, or Webflow?',
    answer:
      'Traditional builders rent you a website that only exists inside their platform. Codebase generates a real codebase you can download, self-host, or extend with any developer. It is open source, runs on open-weight models, and does not collect your data.',
  },
  {
    question: 'Do I need to know how to code?',
    answer:
      'No. You describe what you want in plain language and the AI builds it. If you do code, you get full access to the generated source and can edit anything directly.',
  },
  {
    question: 'Can I use my own domain?',
    answer:
      'Yes. Publish to a Codebase URL instantly, or connect your own domain. Because you own the source, you can also export the site and host it anywhere.',
  },
  {
    question: 'How does pricing work?',
    answer:
      'You can start free. Paid plans are available monthly or annually and include successful-build allowances plus model credits.',
  },
];

export default function AiWebsiteBuilderPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="ai-website-builder-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'AI Website Builder', href: '/ai-website-builder' },
        ])}
      />
      <JsonLd id="ai-website-builder-faq" schemas={faqPage(faqs)} />

      <Box component="section" py={72}>
        <Container size="lg">
          <Stack gap={56}>
            <Stack gap="sm" maw={820}>
              <Badge variant="light" color="blue" size="lg">
                AI website builder
              </Badge>
              <Title order={1} size={48}>
                The AI website builder where you own the code
              </Title>
              <Text size="lg" c="dimmed" style={{ lineHeight: 1.6 }}>
                Describe your website. Watch the AI build it live. Publish it,
                then download the full source — a real codebase, not a locked-in
                page builder export. Portable source. No training on your code.
              </Text>
              <Group gap="sm" mt="xs">
                <Button
                  component={Link}
                  href="/workspace"
                  size="lg"
                  radius="xl"
                  rightSection={<IconArrowRight size={18} />}
                >
                  Start building
                </Button>
                <Button
                  component={Link}
                  href="/gallery"
                  size="lg"
                  radius="xl"
                  variant="outline"
                >
                  See sites built with Codebase
                </Button>
              </Group>
            </Stack>

            <Stack gap="lg">
              <Title order={2} size={32}>
                From description to live website in three steps
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="lg">
                {steps.map(({ title, icon: Icon, accent, detail }) => (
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
                Why builders pick Codebase over page builders
              </Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
                {advantages.map(({ title, icon: Icon, accent, detail }) => (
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
                Build your first site today
              </Title>
              <Text size="md" c="dimmed" ta="center" maw={560} style={{ lineHeight: 1.6 }}>
                Start free, then choose a monthly or annual plan when you need
                more successful builds and model credits.
              </Text>
              <Button component={Link} href="/workspace" rightSection={<IconArrowRight size={18} />}>
                Start building
              </Button>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}
