import type { Metadata } from 'next';
import { Badge, Box, Container, Stack, Text, Title } from '@mantine/core';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { WaitlistSignup } from '@/components/waitlist/WaitlistSignup';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';

const d = routeDescriptions['/waitlist']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/waitlist',
  category: d.category,
  keywords: d.keywords,
});

export default function WaitlistPage() {
  return (
    <MarketingLayout>
      <JsonLd
        id="waitlist-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Waitlist', href: '/waitlist' },
        ])}
      />
      <Box component="section" py={88}>
        <Container size="sm">
          <Stack gap={40}>
            <Stack gap="sm">
              <Badge variant="light" color="blue" size="lg" w="fit-content">
                Early access
              </Badge>
              <Title order={1} size={44}>
                Get invited before the doors open
              </Title>
              <Text size="lg" c="dimmed" style={{ lineHeight: 1.6 }}>
                Join the waitlist and you&apos;ll be first in line when the next
                group of builders gets access.
              </Text>
            </Stack>

            <WaitlistSignup source="waitlist-page" />

          </Stack>
        </Container>
      </Box>
    </MarketingLayout>
  );
}
