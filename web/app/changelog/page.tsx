import type { Metadata } from 'next';
import {
  Badge,
  Box,
  Container,
  List,
  ListItem,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';

const d = routeDescriptions['/changelog']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/changelog',
  category: d.category,
  keywords: d.keywords,
});

// Every entry corresponds to shipped commits on the main branch; every limit
// and promise maps to an open tracker item. Honest beats impressive — alpha
// testers read this page to calibrate expectations.
const changelog = [
  {
    date: 'June 2026',
    title: 'Email foundation and account welcome',
    items: [
      'New accounts now receive a one-time welcome email on first sign-in (OAuth and email/password paths).',
      'Standalone email platform stack for the account welcome sequence and newsletters.',
      'Published landing pages for the AI website builder, AI app builder, and the open-source CLI, plus Tauri desktop positioning on downloads.',
      'Published transparent free, monthly, and annual plan comparisons without artificial scarcity.',
    ],
  },
  {
    date: 'June 2026',
    title: 'Security hardening sweep',
    items: [
      'Closed an unauthenticated account-takeover and session-access hole found in internal review.',
      'Rate-limited project-secrets writes and patched high-severity production dependencies; Dependabot now watches the tree.',
      'The workspace entry point now refuses overtly malicious build intent.',
      'Wrote and published the incident response runbook.',
    ],
  },
  {
    date: 'June 2026',
    title: 'CLI and browser login groundwork',
    items: [
      'Browser OAuth with PKCE: sign in from the terminal through codebase.design without copying API keys.',
      'Scoped public API endpoints now accept OAuth bearer tokens alongside API keys.',
      'Canonical production API base URL wired through the app.',
    ],
  },
  {
    date: 'May–June 2026',
    title: 'Alpha blockers fixed',
    items: [
      'Fixed 500s on /security and /builds and a homepage crash from analytics running on non-Convex routes.',
      'Activation now counts only real usage: a project must reach a successful preview within 24 hours.',
      'Published production build limits (concurrency, queue, timeouts, ownership) at /builds.',
      'Site-wide visual pass: dark glass theme defaults, shared catalog cards, full-height marketing navigation.',
    ],
  },
];

const knownLimits = [
  'Builds: 5 concurrent production builds; queued builds wait their turn. Outer build turns time out at 15 minutes, sandbox phases at 3 minutes (details at /builds).',
  'Desktop: the Apple Silicon macOS build ships today; Windows, Linux, and Intel macOS are queued — watch GitHub releases from /downloads.',
  'CLI: public beta is available at /cli with shell, npm, and PowerShell install paths, browser OAuth, BYOK, local coding-agent workflows, and hosted web builds.',
  'One-click deploy and custom domains: pipeline and infrastructure are live, self-serve UI is still in active development.',
  'Email notifications: infrastructure is in place, but outbound product email stays off until our sending domain completes DNS authentication.',
  'Community chat is feature-flagged and not yet broadly enabled.',
];

const nextUp = [
  'Open-source CLI release with examples.',
  'Windows and Linux desktop builds.',
  'Self-serve custom domains and one-click deploy UI.',
  'Founder welcome sequence and waitlist.',
];

export default function ChangelogPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="changelog-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Changelog', href: '/changelog' },
        ])}
      />
      <Box component="section" py={72}>
        <Container size="md">
          <Stack gap={48}>
            <Stack gap="sm">
              <Badge variant="light" color="blue" size="lg">
                Private alpha
              </Badge>
              <Title order={1} size={44}>
                Changelog and known limits
              </Title>
              <Text size="lg" c="dimmed" style={{ lineHeight: 1.6 }}>
                What shipped, what broke and got fixed, and what does not work
                yet. We would rather you read it here than discover it
                mid-build.
              </Text>
            </Stack>

            <Stack gap="xl">
              {changelog.map((entry) => (
                <Stack key={entry.title} gap="xs">
                  <Text size="sm" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: '0.08em' }}>
                    {entry.date}
                  </Text>
                  <Title order={2} size={24}>
                    {entry.title}
                  </Title>
                  <List spacing="xs" size="sm">
                    {entry.items.map((item) => (
                      <ListItem key={item}>{item}</ListItem>
                    ))}
                  </List>
                </Stack>
              ))}
            </Stack>

            <Stack gap="xs">
              <Title order={2} size={24}>
                Known limits
              </Title>
              <Text size="sm" c="dimmed" style={{ lineHeight: 1.6 }}>
                The honest list. If something here blocks you, tell us — alpha
                feedback is exactly how this list shrinks.
              </Text>
              <List spacing="xs" size="sm">
                {knownLimits.map((item) => (
                  <ListItem key={item}>{item}</ListItem>
                ))}
              </List>
            </Stack>

            <Stack gap="xs">
              <Title order={2} size={24}>
                Next up
              </Title>
              <List spacing="xs" size="sm">
                {nextUp.map((item) => (
                  <ListItem key={item}>{item}</ListItem>
                ))}
              </List>
            </Stack>
          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}
