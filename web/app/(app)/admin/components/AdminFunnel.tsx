'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Box,
  Card,
  Group,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { AdminPeriodToggle, AdminPeriod, formatPct } from './AdminPeriodToggle';

type Step = {
  key: string;
  label: string;
  count: number;
  unit: 'events' | 'users';
  conversionFromPrev: number;
};

type FunnelResponse = {
  period: AdminPeriod;
  windowStart: number;
  generatedAt: number;
  steps: Step[];
  visitMeasurement: string;
  productMeasurement: string;
};

export function AdminFunnel() {
  const externalId = useAdminCallerId();
  const [period, setPeriod] = useState<AdminPeriod>('month');

  const data = useQuery(
    api.admin.lifecycle.launchFunnel,
    externalId ? { callerExternalId: externalId, period } : 'skip',
  ) as FunnelResponse | undefined;

  const steps = data?.steps ?? [];
  const maxCount = Math.max(0, ...steps.map((step) => step.count));

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <div>
          <Title order={2}>Launch funnel</Title>
          <Text size="sm" c="dimmed">
            Visit → build started → working preview → follow-up → paid.
          </Text>
        </div>
        <AdminPeriodToggle value={period} onChange={setPeriod} disabled={!externalId} />
      </Group>

      {!externalId && <Text c="dimmed">Sign in to load funnel.</Text>}
      {externalId && data === undefined && <Text c="dimmed">Loading…</Text>}

      {data && (
        <>
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md">
            {steps.map((s) => (
              <Card
                key={s.key}
                padding="md"
                style={{
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.06)',
                }}
              >
                <Text
                  size="10px"
                  fw={700}
                  c="dimmed"
                  style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}
                >
                  {s.label}
                </Text>
                <Text size="26px" fw={700} mt={4}>
                  {s.count.toLocaleString()}
                </Text>
                <Text size="xs" c="dimmed" mt={2}>
                  {s.key === 'visits'
                    ? s.unit
                    : `${formatPct(s.conversionFromPrev)} from previous · ${s.unit}`}
                </Text>
              </Card>
            ))}
          </SimpleGrid>

          <Card
            padding="md"
            style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.06)',
            }}
          >
            <Title order={5} mb="sm">
              Stage volume
            </Title>
            <Stack gap="xs">
              {steps.map((s) => {
                const widthPct = maxCount > 0 ? (s.count / maxCount) * 100 : 0;
                return (
                  <Box key={s.key}>
                    <Group justify="space-between" mb={2}>
                      <Text size="xs" fw={600}>
                        {s.label}
                      </Text>
                      <Text size="xs" c="dimmed" ff="monospace">
                        {s.count.toLocaleString()} {s.unit}
                      </Text>
                    </Group>
                    <Progress value={widthPct} color="blue" size="md" />
                  </Box>
                );
              })}
            </Stack>
          </Card>

          <Text size="xs" c="dimmed">
            Window opens {new Date(data.windowStart).toLocaleString()} · generated{' '}
            {new Date(data.generatedAt).toLocaleTimeString()}
          </Text>
          <Text size="xs" c="dimmed">
            Visits are {data.visitMeasurement}. Product stages are {data.productMeasurement}.
            The visit-to-build rate is directional because analytics consent is optional.
          </Text>
        </>
      )}
    </Stack>
  );
}
