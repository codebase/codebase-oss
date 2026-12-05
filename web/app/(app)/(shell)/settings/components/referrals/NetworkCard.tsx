'use client';

import { useState } from 'react';
import { Badge, Button, Group, Skeleton, Stack, Table, Text, Title } from '@mantine/core';
import { IconUsers } from '@tabler/icons-react';
import { useLocale, useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import { stageColor, stageLabel } from './helpers';
import type { useReferralGraph } from './useReferrals';

interface Props {
  graph: ReturnType<typeof useReferralGraph>;
}

const PAGE_SIZE = 20;

export function NetworkCard({ graph }: Props) {
  const t = useTranslations('settings.referrals.panel');
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);

  if (graph.isLoading) {
    return (
      <GlassCard>
        <Skeleton height={28} width={160} mb="md" />
        <Skeleton height={120} />
      </GlassCard>
    );
  }

  if (graph.isError) {
    return (
      <GlassCard>
        <ErrorState
          message={graph.error instanceof Error ? graph.error.message : undefined}
          onRetry={() => graph.refetch()}
        />
      </GlassCard>
    );
  }

  const nodes = graph.data?.nodes ?? [];
  const visible = expanded ? nodes : nodes.slice(0, PAGE_SIZE);
  const remaining = Math.max(0, nodes.length - visible.length);

  return (
    <GlassCard>
      <Title order={4} mb="md">{t('network.title')}</Title>
      {nodes.length === 0 ? (
        <Stack gap="sm" align="center" py="lg">
          <IconUsers size={32} style={{ opacity: 0.3 }} aria-hidden />
          <Text size="sm" c="dimmed" ta="center" maw={360}>{t('network.empty')}</Text>
          <Group gap="lg" mt="xs" wrap="wrap" justify="center">
            <Group gap={4}><Badge variant="dot" color="gray" size="xs">{t('stages.click')}</Badge><Text size="10px" c="dimmed">{t('network.stageDescriptions.click')}</Text></Group>
            <Group gap={4}><Badge variant="dot" color="violet" size="xs">{t('stages.signup')}</Badge><Text size="10px" c="dimmed">{t('network.stageDescriptions.signup')}</Text></Group>
            <Group gap={4}><Badge variant="dot" color="green" size="xs">{t('stages.conversion')}</Badge><Text size="10px" c="dimmed">{t('network.stageDescriptions.conversion')}</Text></Group>
            <Group gap={4}><Badge variant="dot" color="orange" size="xs">{t('stages.hosting')}</Badge><Text size="10px" c="dimmed">{t('network.stageDescriptions.hosting')}</Text></Group>
          </Group>
        </Stack>
      ) : (
        <>
          <Text size="xs" c="dimmed" mb="sm">{t('network.count', { count: nodes.length })}</Text>
          <Table highlightOnHover withTableBorder={false}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th style={{ fontSize: 11 }}>{t('network.headers.user')}</Table.Th>
                <Table.Th style={{ fontSize: 11 }}>{t('network.headers.stage')}</Table.Th>
                <Table.Th style={{ fontSize: 11 }}>{t('network.headers.joined')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {visible.map((n) => (
                <Table.Tr key={n.id}>
                  <Table.Td>
                    <Text size="xs" fw={500}>
                      {n.label || t('network.userFallback', { id: n.id.slice(0, 8) })}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge
                      variant="light"
                      color={stageColor(n.stage)}
                      size="xs"
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {stageLabel(n.stage, t)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {n.joinedAt ? new Date(n.joinedAt).toLocaleDateString(locale) : '—'}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {remaining > 0 && (
            <Group justify="center" mt="xs">
              <Button variant="subtle" size="compact-xs" onClick={() => setExpanded(true)}>
                {t('network.more', { count: remaining })}
              </Button>
            </Group>
          )}
        </>
      )}
    </GlassCard>
  );
}
