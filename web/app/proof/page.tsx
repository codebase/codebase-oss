import type { Metadata } from 'next';
import Link from 'next/link';
import { Anchor, Badge, Code, List, ListItem, Paper, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { StaticDocShell } from '@/components/layout/StaticDocShell';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { breadcrumbList } from '@/lib/seo/jsonld';
import {
  BASESCAN_ADDRESS,
  BASESCAN_TX,
  BASE_CHAIN_NAME,
  BASE_MAINNET,
  FALLBACK_OFFER,
  PAID_BUILDS,
  PAYER,
  PAY_TO,
  USDC_ON_BASE,
  describeProbe,
} from '@/lib/proof/evidence';
import { fetchLatestProofRun, fetchLiveOffer, type ProofRun } from '@/lib/proof/latest';

export const metadata: Metadata = buildMetadata({
  title: 'Proof, not claims',
  description:
    'Real payments from an AI agent on Base mainnet, verified on the chain, and the checks every Codebase release passes against production: agent journey, publish, Base mini app. Verify each one yourself.',
  pathname: '/proof',
  category: 'marketing',
  keywords: ['x402', 'agent payments', 'usdc on base', 'proof', 'live checks', 'ai agent api'],
});

// The checks table is read from the backend on every visit, never cached.
export const dynamic = 'force-dynamic';

const API = 'https://codebase.design';

const VERIFY_402 = `curl -i -X POST ${API}/api/v1/builds \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "A tip calculator"}'
# → HTTP 402. The PAYMENT-REQUIRED header carries the x402 offer an agent
#   signs; the body repeats the price, the network and the credits one
#   payment buys. No key, no account, nothing charged for asking.`;

function formatUtc(value: string | number): string {
  return `${new Date(value).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

function CodeBlock({ children, label }: { children: string; label: string }) {
  return (
    <Code
      block
      aria-label={label}
      style={{ fontSize: 13, lineHeight: 1.55, overflowX: 'auto', whiteSpace: 'pre', maxWidth: '100%' }}
    >
      {children}
    </Code>
  );
}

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

function Address({ value }: { value: string }) {
  return (
    <Anchor href={`${BASESCAN_ADDRESS}${value}`} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>
      <Code>{value}</Code>
    </Anchor>
  );
}

function LiveChecks({ latest }: { latest: ProofRun | null }) {
  if (!latest) {
    return (
      <Paper withBorder radius="md" p="md">
        <Text fw={600}>No run recorded yet.</Text>
        <Text c="dimmed" size="sm">
          The release chain posts results after each deploy. Until it has, this table stays empty: we would rather
          show nothing than a number we did not measure.
        </Text>
      </Paper>
    );
  }
  return (
    <Stack gap="sm">
      <Text c="dimmed" size="sm">
        Release <Code>{latest.releaseName}</Code> (<Code>{latest.releaseSha.slice(0, 7)}</Code>), recorded{' '}
        {formatUtc(latest.recordedAt)}.{' '}
        <Badge variant="light" color={latest.ok ? 'green' : 'red'} size="sm" radius="sm" style={{ textTransform: 'none' }}>
          {latest.ok ? 'every check passed' : 'a check failed'}
        </Badge>
      </Text>
      <Table.ScrollContainer minWidth={560}>
        <Table verticalSpacing="sm" withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Probe</Table.Th>
              <Table.Th>What it exercises</Table.Th>
              <Table.Th>Passed</Table.Th>
              <Table.Th>Took</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {latest.runs.map((run) => {
              const described = describeProbe(run.probe);
              const green = run.total > 0 && run.passed === run.total;
              return (
                <Table.Tr key={run.probe}>
                  <Table.Td>
                    <Text fw={600} size="sm">{described?.label ?? run.probe}</Text>
                    <Text c="dimmed" size="xs"><Code>{run.probe}</Code></Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{described?.exercises ?? 'A probe this page has no description for yet.'}</Text>
                    {run.notes && <Text size="xs" c="dimmed">{run.notes}</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" fw={600} c={green ? 'green' : 'red'}>
                      {run.passed}/{run.total}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{run.durationMs !== undefined ? formatDuration(run.durationMs) : '—'}</Text>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}

export default async function ProofPage() {
  const [latest, offer] = await Promise.all([fetchLatestProofRun(), fetchLiveOffer()]);

  return (
    <MarketingLayout>
      <JsonLd
        id="proof-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Proof', href: '/proof' },
        ])}
      />
      <StaticDocShell
        eyebrow="Proof, not claims"
        title="An agent paid a dollar and got an app. Here is the receipt."
        subtitle="Everything on this page is either on the Base blockchain, where anyone can read it, or measured by the checks every release runs against production. Where we have no measurement, we say so."
      >
        <Stack gap={40}>
          <Section id="paid" title="An agent paid for this">
            <Text c="dimmed">
              Three payments on {BASE_CHAIN_NAME} mainnet (<Code>{BASE_MAINNET}</Code>), each $1.00 in USDC from the
              same agent wallet to Codebase&apos;s receiver, settled through x402 and verified from the chain. Each
              one bought credits and a key, and each key built an app. The times, build lengths and sizes come from
              our server logs for those requests.
            </Text>
            <List spacing="xs" size="sm">
              <ListItem>Payer (the agent&apos;s wallet): <Address value={PAYER} /></ListItem>
              <ListItem>Receiver (Codebase): <Address value={PAY_TO} /></ListItem>
              <ListItem>Asset: USDC <Address value={USDC_ON_BASE} /></ListItem>
            </List>
            <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
              {PAID_BUILDS.map((build) => (
                <Paper key={build.hash} withBorder radius="md" p="md">
                  <Stack gap={6}>
                    <Text fw={700}>{build.title}</Text>
                    <Text size="sm" c="dimmed">{formatUtc(build.settledAt)} · ${build.amountUsd} USDC</Text>
                    <Text size="sm">Built: {build.built}</Text>
                    <List size="sm" spacing={4}>
                      {build.facts.map((fact) => <ListItem key={fact}>{fact}</ListItem>)}
                    </List>
                    <Anchor
                      href={`${BASESCAN_TX}${build.hash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      size="sm"
                      style={{ wordBreak: 'break-all' }}
                    >
                      View on BaseScan: <Code>{build.hash}</Code>
                    </Anchor>
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>
          </Section>

          <Section id="checks" title="Live checks">
            <Text c="dimmed">
              Every release runs three probes against production with an ordinary account: the agent journey, the
              publish lifecycle, and a Base mini app. Each probe counts its checks and the release chain records the
              counts; this table reads them from <Code>GET /api/v1/proof/latest</Code> on every visit.
            </Text>
            <LiveChecks latest={latest} />
          </Section>

          <Section id="verify" title="Verify it yourself">
            <Text c="dimmed">
              Ask for a build with no key. The API answers with the x402 offer instead of a sales page:
            </Text>
            <CodeBlock label="Ask for a build without a key">{VERIFY_402}</CodeBlock>
            <Text c="dimmed" size="sm">
              {offer
                ? <>Right now the offer is <Code>{offer.price}</Code> for {offer.credits} credits on <Code>{offer.network}</Code>, read from that same 402 when this page was rendered.</>
                : <>As of {FALLBACK_OFFER.asOf} the offer was <Code>{FALLBACK_OFFER.price}</Code> for {FALLBACK_OFFER.credits} credits on <Code>{BASE_MAINNET}</Code>; the live offer could not be read when this page was rendered, so run the command to see today&apos;s.</>}
            </Text>
            <Text c="dimmed">
              The rest is public too: the <Anchor href="/.well-known/agent-card.json">agent card</Anchor>,{' '}
              <Anchor href="/llms.txt">llms.txt</Anchor>, the <Anchor href="/agents/skill.md">skill file</Anchor> an
              agent loads as instructions, the <Anchor href="/api-docs/">OpenAPI reference</Anchor>, and the{' '}
              <Anchor component={Link} href="/agents">agents page</Anchor> that walks the whole loop. The three
              transactions above open on BaseScan; the receipts are what we checked.
            </Text>
          </Section>

          <Section id="not-yet" title="What we do not claim yet">
            <List spacing="sm">
              <ListItem>
                <Text fw={600}>Onchain scores, tips and posts.</Text>
                <Text c="dimmed">
                  The shared contracts for them are written and tested but not deployed. Until they are, a Base game
                  built here keeps its scores on the device and the onchain hooks say so instead of pretending.
                </Text>
              </ListItem>
              <ListItem>
                <Text fw={600}>A token.</Text>
                <Text c="dimmed">There is no Codebase token and none is planned here. Agents pay in USDC.</Text>
              </ListItem>
              <ListItem>
                <Text fw={600}>Numbers we have not measured.</Text>
                <Text c="dimmed">
                  No uptime figure, no volume, no customer count. When a number is not on this page, we do not have it
                  yet.
                </Text>
              </ListItem>
            </List>
          </Section>
        </Stack>
      </StaticDocShell>
    </MarketingLayout>
  );
}
