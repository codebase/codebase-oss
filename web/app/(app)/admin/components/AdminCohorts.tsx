'use client';

import { useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Box,
  Card,
  Group,
  NumberInput,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { formatPct } from './AdminPeriodToggle';

type CohortRow = {
  cohortStart: number;
  size: number;
  retention: number[];
};

type CohortsResponse = {
  generatedAt: number;
  cohortCount: number;
  rows: CohortRow[];
};

function cellColour(pct: number): string {
  // Sequential blue ramp: stronger = higher retention.
  if (pct >= 0.6) return 'rgba(34,197,94,0.55)';
  if (pct >= 0.4) return 'rgba(59,130,246,0.55)';
  if (pct >= 0.25) return 'rgba(59,130,246,0.35)';
  if (pct >= 0.1) return 'rgba(59,130,246,0.18)';
  if (pct > 0) return 'rgba(255,255,255,0.06)';
  return 'transparent';
}

export function AdminCohorts() {
  const externalId = useAdminCallerId();
  const [weeks, setWeeks] = useState<number | string>(12);

  const data = useQuery(
    api.admin.lifecycle.cohorts,
    externalId ? { callerExternalId: externalId, weeks: Number(weeks) } : 'skip',
  ) as CohortsResponse | undefined;

  const headers = useMemo(() => {
    const cols = (data?.cohortCount ?? Number(weeks)) || 12;
    return Array.from({ length: cols }, (_, i) => `W${i}`);
  }, [data?.cohortCount, weeks]);

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Cohort retention</Title>
        <Text size="sm" c="dimmed">
          Each row is a weekly signup cohort. Cells show the share of that cohort
          that returned (≥1 build) in week N after signup.
        </Text>
      </div>

      <Group>
        <NumberInput
          label="Cohort weeks"
          value={weeks}
          onChange={(v) => setWeeks(v)}
          min={4}
          max={24}
          step={1}
          style={{ width: 140 }}
        />
      </Group>

      <Card
        padding="sm"
        style={{
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        {!externalId && <Text c="dimmed">Sign in to load cohorts.</Text>}
        {externalId && data === undefined && <Text c="dimmed">Loading…</Text>}
        {data && data.rows.every((r) => r.size === 0) && (
          <Text c="dimmed">
            No signups in the window yet — table lights up after the first cohort.
          </Text>
        )}
        {data && data.rows.some((r) => r.size > 0) && (
          <Box style={{ overflowX: 'auto' }}>
            <Table withTableBorder withColumnBorders style={{ minWidth: 720 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Cohort week</Table.Th>
                  <Table.Th>Size</Table.Th>
                  {headers.map((h) => (
                    <Table.Th key={h} style={{ textAlign: 'center' }}>
                      {h}
                    </Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.rows.map((r) => (
                  <Table.Tr key={r.cohortStart}>
                    <Table.Td>
                      <Text size="xs" ff="monospace">
                        {new Date(r.cohortStart).toISOString().slice(0, 10)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {r.size.toLocaleString()}
                      </Text>
                    </Table.Td>
                    {headers.map((_, i) => {
                      const pct = r.retention[i];
                      if (pct === undefined) {
                        return <Table.Td key={i} />;
                      }
                      return (
                        <Table.Td
                          key={i}
                          style={{
                            background: cellColour(pct),
                            textAlign: 'center',
                          }}
                        >
                          <Text size="xs" fw={pct >= 0.4 ? 600 : 400}>
                            {pct === 0 ? '—' : formatPct(pct, 0)}
                          </Text>
                        </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Box>
        )}
      </Card>
    </Stack>
  );
}
