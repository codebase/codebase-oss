import type { Metadata } from 'next';
import { List, ListItem, Stack, Title } from '@mantine/core';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { StaticDocShell } from '@/components/layout/StaticDocShell';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { breadcrumbList } from '@/lib/seo/jsonld';

export const metadata: Metadata = buildMetadata({
  title: 'Security',
  description:
    'Security contact, vulnerability reporting scope, and responsible disclosure guidance for Codebase Design.',
  pathname: '/security',
  category: 'marketing',
  keywords: ['security', 'vulnerability disclosure', 'security.txt'],
});

export default function SecurityPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="security-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Security', href: '/security' },
        ])}
      />
      <StaticDocShell
        eyebrow="Trust & safety"
        title="Security"
        subtitle="Report suspected vulnerabilities to security@codebase.design. Include affected URLs, reproduction steps, impact, and any logs or screenshots that help us verify the issue quickly."
      >
        <Stack gap="xl">
          <Stack gap="md">
            <Title order={2} size={24}>
              Reporting scope
            </Title>
            <List spacing="sm">
              <ListItem>Public Codebase Design web, API, workspace, settings, publish, and CDN surfaces.</ListItem>
              <ListItem>Authentication, authorization, data isolation, build isolation, and deployment controls.</ListItem>
              <ListItem>Security headers, privacy-sensitive data exposure, and production configuration issues.</ListItem>
            </List>
          </Stack>

          <Stack gap="md">
            <Title order={2} size={24}>
              Responsible disclosure
            </Title>
            <List spacing="sm">
              <ListItem>Do not access, modify, delete, or exfiltrate data that is not yours.</ListItem>
              <ListItem>Do not run denial-of-service, spam, social engineering, or physical security tests.</ListItem>
              <ListItem>Give us a reasonable window to validate and remediate before public disclosure.</ListItem>
            </List>
          </Stack>
        </Stack>
      </StaticDocShell>
    </MarketingLayout>
  );
}
