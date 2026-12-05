import type { CSSProperties } from 'react';
import {
  Anchor,
  Badge,
  Box,
  Button,
  Container,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconArrowRight, IconChartBar, IconGift, IconLink, IconUsers } from '@tabler/icons-react';
import Link from 'next/link';
import { MarketingLayout } from '@/components/layout/MarketingLayout';

const steps = [
  {
    icon: IconLink,
    title: 'Share a tracked link',
    description: 'Referral parameters stay attached as visitors move from this page into signup or account settings.',
  },
  {
    icon: IconUsers,
    title: 'Invite serious builders',
    description: 'Send founders, operators, and teams to a builder-first pitch before they create their workspace.',
  },
  {
    icon: IconChartBar,
    title: 'Watch attribution',
    description: 'The authenticated dashboard shows referral codes, events, funnel movement, and reward progress.',
  },
];

const dashboardItems = [
  'Referral code and share cards',
  'Signup, activation, and paid conversion counters',
  'Network graph and event timeline',
  'Rewards ledger and tier progress',
];

function trackedHref(pathname: string, params: Record<string, string | string[] | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.trim()) qs.set(key, value);
  }
  qs.set('source', 'referrals');
  const suffix = qs.toString();
  return suffix ? `${pathname}?${suffix}` : pathname;
}

export default async function ReferralsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const signupHref = trackedHref('/login', params);
  const dashboardHref = trackedHref('/settings/referrals', params);

  return (
    <MarketingLayout>
      <Box style={pageStyle}>
        <Container size="lg" py={{ base: 48, md: 72 }}>
          <Stack gap={40}>
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing={{ base: 32, md: 48 }} verticalSpacing={32}>
              <Stack gap={22} justify="center">
                <Group gap={8}>
                  <Badge variant="light" color="violet" size="lg">
                    Builder referral program
                  </Badge>
                  <Badge variant="outline" color="gray" size="lg">
                    Attribution preserved
                  </Badge>
                </Group>

                <Stack gap={14}>
                  <Title order={1} style={heroTitleStyle}>
                    Invite builders. Keep the credit.
                  </Title>
                  <Text size="xl" c="dimmed" maw={620} lh={1.55}>
                    Share Codebase with founders and teams who want to build apps they own. Referral
                    tags stay on the path into signup, then the app dashboard handles tracking,
                    rewards, and follow-up.
                  </Text>
                </Stack>

                <Group gap="sm">
                  <Button
                    component={Link}
                    href={signupHref}
                    size="md"
                    radius="md"
                    rightSection={<IconArrowRight size={16} />}
                  >
                    Start with a referral
                  </Button>
                  <Button component={Link} href={dashboardHref} size="md" radius="md" variant="default">
                    Open referral dashboard
                  </Button>
                </Group>
              </Stack>

              <Paper withBorder radius="md" p={{ base: 20, md: 28 }} style={panelStyle}>
                <Stack gap={18}>
                  <ThemeIcon size={44} radius="md" variant="light" color="violet">
                    <IconGift size={24} />
                  </ThemeIcon>
                  <Stack gap={6}>
                    <Title order={2} size="h3">
                      What the dashboard tracks
                    </Title>
                    <Text c="dimmed" lh={1.55}>
                      The public page introduces the program; the signed-in surface keeps the private
                      referral data and reward state where it belongs.
                    </Text>
                  </Stack>
                  <Stack gap={10}>
                    {dashboardItems.map((item) => (
                      <Group key={item} gap={10} wrap="nowrap">
                        <Box style={checkStyle} aria-hidden="true" />
                        <Text size="sm">{item}</Text>
                      </Group>
                    ))}
                  </Stack>
                </Stack>
              </Paper>
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
              {steps.map(({ icon: Icon, title, description }) => (
                <Paper key={title} withBorder radius="md" p="lg" style={cardStyle}>
                  <Stack gap={14}>
                    <ThemeIcon size={38} radius="md" variant="light" color="blue">
                      <Icon size={20} />
                    </ThemeIcon>
                    <Stack gap={6}>
                      <Title order={2} size="h4">
                        {title}
                      </Title>
                      <Text size="sm" c="dimmed" lh={1.55}>
                        {description}
                      </Text>
                    </Stack>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>

            <Paper withBorder radius="md" p={{ base: 20, md: 28 }} style={noteStyle}>
              <Group justify="space-between" gap="lg" align="center">
                <Stack gap={6} maw={660}>
                  <Title order={2} size="h3">
                    Already accepted an invite?
                  </Title>
                  <Text c="dimmed" lh={1.55}>
                    Continue into your account to see pending attribution, your referral code, and
                    reward progress. Query parameters from shared links are forwarded intact.
                  </Text>
                </Stack>
                <Anchor component={Link} href={dashboardHref} fw={700}>
                  View referrals in settings
                </Anchor>
              </Group>
            </Paper>
          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}

const pageStyle: CSSProperties = {
  minHeight: 'calc(100vh - 42px)',
  background:
    'linear-gradient(180deg, rgba(248,250,252,0.96) 0%, rgba(255,255,255,1) 58%, rgba(246,248,251,1) 100%)',
};

const heroTitleStyle: CSSProperties = {
  fontSize: 'clamp(2.35rem, 5vw, 4.6rem)',
  lineHeight: 1,
  letterSpacing: 0,
  maxWidth: 720,
};

const panelStyle: CSSProperties = {
  background: 'rgba(255,255,255,0.92)',
  boxShadow: '0 24px 80px rgba(15,23,42,0.08)',
};

const cardStyle: CSSProperties = {
  background: 'rgba(255,255,255,0.88)',
  height: '100%',
};

const noteStyle: CSSProperties = {
  background: 'rgba(248,250,252,0.9)',
};

const checkStyle: CSSProperties = {
  width: 8,
  height: 8,
  borderRadius: 999,
  background: '#7c3aed',
  flex: '0 0 auto',
};
