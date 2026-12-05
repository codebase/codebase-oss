'use client';

/**
 * The visual half of /models. Mantine's responsive Box props and compound
 * table parts need the client bundle: rendered straight from the server
 * component, the production build served a 500 ("Element type is invalid")
 * while the dev server rendered it fine. The server page only fetches.
 */
import Link from 'next/link';
import { Anchor, Badge, Box, Group, Paper, Stack, Table, Text, Title } from '@mantine/core';
import { StaticDocShell } from '@/components/layout/StaticDocShell';
import type { ModelUsagePayload, ModelUsageRow } from '@/lib/modelUsage';
import { costCell, orderedRows, relativeLabel, retailLabel, x402Builds } from './_lib/modelRows';

const FOOTNOTE =
  'First builds vary with the prompt: a one-screen app can cost a few credits, a multi-page app with data many more. Reasoning models spend credits on thinking before they write, so they sit above their rate ratio.';

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <Stack gap="md" component="section" aria-labelledby={id}>
      <Title order={2} size={24} id={id}>
        {title}
      </Title>
      {children}
    </Stack>
  );
}

function CostText({ row }: { row: ModelUsageRow }) {
  const cost = costCell(row);
  return (
    <Stack gap={2}>
      {cost.range ? <Text size="sm" fw={600}>{cost.range}</Text> : <Text size="sm" c="dimmed">—</Text>}
      {cost.median && <Text size="xs" c="dimmed">{cost.median}</Text>}
      <Text size="xs" c={cost.estimated ? 'orange' : 'dimmed'}>{cost.basis}</Text>
    </Stack>
  );
}

function ModelTable({ rows }: { rows: ModelUsageRow[] }) {
  return (
    <Table.ScrollContainer minWidth={640}>
      <Table verticalSpacing="sm" highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Model</Table.Th>
            <Table.Th>Good for</Table.Th>
            <Table.Th>Relative cost</Table.Th>
            <Table.Th>Credits per typical build</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr key={row.id}>
              <Table.Td>
                <Text size="sm" fw={600}>{row.name}</Text>
                <Text size="xs" c="dimmed">{retailLabel(row.retail)} per Mtok</Text>
              </Table.Td>
              <Table.Td><Text size="sm">{row.description}</Text></Table.Td>
              <Table.Td><Text size="sm">{relativeLabel(row.relativeRate)}</Text></Table.Td>
              <Table.Td><CostText row={row} /></Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function ModelCards({ rows }: { rows: ModelUsageRow[] }) {
  return (
    <Stack gap="sm">
      {rows.map((row) => (
        <Paper key={row.id} withBorder radius="md" p="md">
          <Stack gap={6}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Text fw={600}>{row.name}</Text>
              <Badge variant="light" style={{ textTransform: 'none', flexShrink: 0 }}>{relativeLabel(row.relativeRate)}</Badge>
            </Group>
            <Text size="sm" c="dimmed">{row.description}</Text>
            <Text size="xs" c="dimmed">{retailLabel(row.retail)} per Mtok</Text>
            <CostText row={row} />
          </Stack>
        </Paper>
      ))}
    </Stack>
  );
}

function HowToPick({ payload }: { payload: ModelUsagePayload }) {
  const auto = payload.auto;
  const pay = x402Builds(payload);
  return (
    <Text>
      The default is {auto.name}. It is the cheapest model here and it finishes most builds, so start there and
      switch only when a build needs more.{' '}
      {auto.measured && (
        <>Half of {auto.name} builds cost {auto.measured.median.toLocaleString('en-US')} credits or less.{' '}</>
      )}
      {pay && (
        <>An agent paying with x402 gets {pay.credits.toLocaleString('en-US')} credits for ${pay.priceUsd.toLocaleString('en-US')} in
        USDC, roughly {pay.builds.toLocaleString('en-US')} {auto.name} builds.{' '}</>
      )}
      Pick a higher-rate model when the task is long or needs stronger reasoning; the relative cost column says how
      much more each credit of work costs.
    </Text>
  );
}

export function ModelsPageClient({ payload }: { payload: ModelUsagePayload | null }) {
  const rows = payload ? orderedRows(payload) : [];
  const windowDays = payload?.windowDays ?? null;

  return (
    <StaticDocShell
      eyebrow="Models"
      title="Open models, billed at retail."
      subtitle="Codebase runs on open models billed at their retail rate: 1 credit = $0.001 of retail usage, and you keep the source."
    >
      <Stack gap={40}>
        <Section id="costs" title="What a build costs">
          {payload && rows.length > 0 ? (
            <Stack gap="md">
              <Text c="dimmed" size="sm">
                Credits per build are measured from successful builds over the last{' '}
                {windowDays ?? 90} days: the range is the middle half of builds (25th to 75th percentile), and the
                median is the build in the middle. Relative cost compares each model&apos;s retail output rate with{' '}
                {payload.auto.name}&apos;s.
              </Text>
              <Box visibleFrom="sm"><ModelTable rows={rows} /></Box>
              <Box hiddenFrom="sm"><ModelCards rows={rows} /></Box>
              <Text size="xs" c="dimmed">{FOOTNOTE}</Text>
            </Stack>
          ) : (
            <Stack gap="sm">
              <Text c="dimmed">
                Live build costs are not available right now. Every model is billed at its retail rate, 1 credit =
                $0.001, and a build that fails final QA is not charged. Try again in a minute, or see the{' '}
                <Anchor component={Link} href="/pricing">pricing page</Anchor> for plans.
              </Text>
            </Stack>
          )}
        </Section>

        {payload && (
          <Section id="pick" title="How to pick">
            <HowToPick payload={payload} />
          </Section>
        )}

        <Section id="billing" title="How billing works">
          <Text c="dimmed">
            A build is charged the credits its model tokens cost at the retail rate, after it passes final automated
            QA. If QA fails, the build is not charged. Plans and credit packs are on the{' '}
            <Anchor component={Link} href="/pricing">pricing page</Anchor>; agents can also pay per build with x402 on
            the <Anchor component={Link} href="/agents">agents page</Anchor>.
          </Text>
        </Section>
      </Stack>
    </StaticDocShell>
  );
}
