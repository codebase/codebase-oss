'use client';

import { Badge, Card, Group, Text } from '@mantine/core';

type Props = {
  icon: React.ReactNode;
  label: string;
  value: number | undefined;
  signedIn: boolean;
  tone?: string;
  sublabel?: string;
};

/**
 * Small header-strip card. Shows a numeric value when signed in, a dash
 * when a summary query is skipped so the panel still reads as "populated"
 * before auth completes.
 */
export function AdminStatCard({ icon, label, value, signedIn, tone = 'gray', sublabel }: Props) {
  const display = signedIn ? (value ?? 0).toLocaleString() : '—';
  return (
    <Card
      padding="sm"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Group gap={6}>
        <Badge size="xs" variant="light" color={tone}>
          {icon}
        </Badge>
        <Text
          size="10px"
          c="dimmed"
          fw={600}
          style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}
        >
          {label}
        </Text>
      </Group>
      <Text size="22px" fw={700} mt={2}>
        {display}
      </Text>
      {sublabel && (
        <Text size="10px" c="dimmed">
          {sublabel}
        </Text>
      )}
    </Card>
  );
}
