'use client';

import { Alert, Badge, Code, Group, Stack, Text, useMantineColorScheme } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';

const WEBHOOK_EVENTS = [
  { event: 'build.completed', payload: '{ projectId, buildId, status, durationMs, scaffold }' },
  { event: 'build.failed', payload: '{ projectId, buildId, exitCode, validatorReason? }' },
  { event: 'deploy.status_changed', payload: '{ projectId, deployId, status, url? }' },
  { event: 'credits.low', payload: '{ remaining, planLimit, periodEnd }' },
  { event: 'gallery.published', payload: '{ projectId, slug, publishedAt }' },
  { event: 'apikey.revoked', payload: '{ keyId, revokedAt, revokedBy }' },
] as const;

const DELIVERY_HEADERS = [
  'X-Codebase-Event',
  'X-Codebase-Delivery',
  'X-Codebase-Signature',
  'X-Codebase-Event-Test',
] as const;

const RETRY_SCHEDULE = ['1m', '5m', '30m', '2h', '12h', '24h'] as const;

export function WebhooksPanel() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);

  return (
    <Stack gap="lg">
      <SettingsSection
        title="Delivery contract"
        description="Webhook receivers let your backend react to build, deploy, gallery, billing, and API-key events without polling."
      >
        <Stack gap="md">
          <Alert
            color="blue"
            variant={isDark ? 'light' : 'outline'}
            icon={<IconInfoCircle size={16} />}
            title="Current surface"
          >
            Endpoint registration and test-event controls are managed outside this panel today. This view keeps the supported event catalog, headers, retry policy, and signing contract discoverable from Settings.
          </Alert>

          <Text size="sm" c={tokens.textMuted} style={{ lineHeight: 1.7 }}>
            Receivers must return <Code>2xx</Code> within <Code>10 seconds</Code>. Timeouts, network failures, and non-2xx responses are retried with exponential backoff.
          </Text>

          <Group gap="xs">
            {RETRY_SCHEDULE.map((step) => (
              <Badge key={step} variant={isDark ? 'light' : 'outline'} color="blue">
                {step}
              </Badge>
            ))}
          </Group>

          <Stack gap={8}>
            {DELIVERY_HEADERS.map((header) => (
              <Text key={header} size="sm" c={tokens.textMuted} style={{ lineHeight: 1.6 }}>
                <Code>{header}</Code>
              </Text>
            ))}
          </Stack>
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Supported events"
        description="Current public event types documented for account-level integrations."
      >
        <Stack gap="sm">
          {WEBHOOK_EVENTS.map(({ event, payload }) => (
            <Stack key={event} gap={4}>
              <Group gap="xs" wrap="wrap">
                <Badge variant={isDark ? 'light' : 'outline'} color="grape">
                  {event}
                </Badge>
                <Code>{payload}</Code>
              </Group>
            </Stack>
          ))}
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Signing and local development"
        description="Deliveries are signed with HMAC-SHA-256 and carry enough metadata to verify freshness and deduplicate retries."
      >
        <Stack gap="sm">
          <Text size="sm" c={tokens.textMuted} style={{ lineHeight: 1.7 }}>
            Verify <Code>X-Codebase-Signature</Code> against the raw request body and reject timestamps older than five minutes. Use the event name plus the event&apos;s primary identifier as your idempotency key.
          </Text>
          <Text size="sm" c={tokens.textMuted} style={{ lineHeight: 1.7 }}>
            Test deliveries include <Code>X-Codebase-Event-Test: true</Code> and otherwise use the same headers, payload shape, and signing flow as live events.
          </Text>
        </Stack>
      </SettingsSection>
    </Stack>
  );
}
