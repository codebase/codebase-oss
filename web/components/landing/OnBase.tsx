'use client';

import Link from 'next/link';
import { Anchor, Box, Button, Container, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { IconArrowRight } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { BASE_APPS } from '@/lib/baseApps';

/**
 * The Base section of the landing page. Copy stays truthful to the flow
 * that exists: wallet sign-in, a Sepolia preview, publish to the app's own
 * codebase.guru address on mainnet, then list it on Base.dev. The four
 * recipe cards come from the same catalog the Base Builder uses, so the
 * landing page can never advertise a recipe that is not there.
 */
export function OnBase() {
  const t = useTranslations('marketing.onBase');

  return (
    <Box component="section" id="base" py={{ base: 64, md: 96 }} aria-labelledby="on-base-title">
      <Container size="lg">
        <Stack gap="xl">
          <Stack gap="sm" maw={720}>
            <Text size="sm" fw={600} tt="uppercase" style={{ letterSpacing: '0.08em' }} c="blue">
              {t('eyebrow')}
            </Text>
            <Title id="on-base-title" order={2} style={{ textWrap: 'balance' }}>
              {t('title')}
            </Title>
            <Text c="dimmed" size="lg">
              {t('description')}
            </Text>
          </Stack>

          <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
            {BASE_APPS.map((app) => (
              <Box
                key={app.recipe}
                p="lg"
                style={{
                  borderRadius: 'var(--mantine-radius-lg)',
                  border: '1px solid var(--mantine-color-default-border)',
                  borderTop: `3px solid ${app.accent}`,
                  background: 'var(--mantine-color-body)',
                }}
                data-testid={`on-base-recipe-${app.recipe}`}
              >
                <Stack gap={6}>
                  <Text fw={600}>{app.label}</Text>
                  <Text size="sm">{app.hint}</Text>
                  <Text size="sm" fs="italic" mt={4}>
                    “{app.examples[0]}”
                  </Text>
                </Stack>
              </Box>
            ))}
          </SimpleGrid>

          <Group gap="lg" align="center" wrap="wrap">
            <Button component={Link} href="/base-builder" size="md" rightSection={<IconArrowRight size={16} />}>
              {t('cta')}
            </Button>
            <Text size="sm" c="dimmed">
              {t('agentsLead')}{' '}
              <Anchor component={Link} href="/agents" size="sm" underline="always">
                {t('agentsLink')}
              </Anchor>
            </Text>
          </Group>
        </Stack>
      </Container>
    </Box>
  );
}
