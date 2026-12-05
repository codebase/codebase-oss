'use client';

import { useEffect } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { Code, Drawer, Group, ScrollArea, Stack, Table, Tabs, Text } from '@mantine/core';
import { OpsBadge, OpsCard, OpsStat, OpsStatStrip, OpsTable, fmtDate } from '../../components/AdminOps';
import {
  fmtDuration,
  stageLabel,
  toneForLogKind,
} from '../../components/AdminSessions.helpers';

type Detail = {
  session: {
    sessionId: string;
    email: string | null;
    userId: string;
    projectId: string;
    projectSlug: string | null;
    projectStatus: string | null;
    model: string;
    provider: string;
    state: string;
    projectType: string;
    originalPrompt: string;
    buildCount: number;
    buildStage: number | null;
    buildCompleted: boolean;
    published: boolean;
    questionCount: number;
    lastActivity: number;
    forkedFrom: string | null;
  };
  toolStats: { total: number; failed: number; slowestMs: number | null; totalMs: number };
  logs: Array<{ _id: string; kind: string; text: string; buildIndex: number | null; timestamp: number }>;
  tools: Array<{
    _id: string;
    toolName: string;
    inputSummary: string | null;
    outputSummary: string | null;
    durationMs: number | null;
    success: boolean | null;
    errorMessage: string | null;
    turnIndex: number | null;
    timestamp: number;
  }>;
  chat: Array<{
    _id: string;
    role: string;
    content: string;
    contentTruncated: boolean;
    timestamp: number;
  }>;
  truncated: { logs: boolean; tools: boolean; chat: boolean };
};

export function SessionDrawer({
  sessionId,
  externalId,
  onClose,
}: {
  sessionId: string | null;
  externalId: string | null;
  onClose: () => void;
}) {
  const detail = useQuery(
    api.admin.sessions.detail,
    sessionId && externalId ? { callerExternalId: externalId, sessionId } : 'skip',
  ) as Detail | null | undefined;

  const recordInspection = useMutation(api.admin.sessions.recordInspection);

  // Reading customer content is an auditable event, so the record is written
  // when the drawer opens rather than left to the operator's discretion.
  useEffect(() => {
    if (!sessionId || !externalId) return;
    void recordInspection({ callerExternalId: externalId, sessionId }).catch(() => {
      // A failed audit write must not hide the data the operator already has
      // on screen; the read itself is still gated server-side.
    });
  }, [sessionId, externalId, recordInspection]);

  const s = detail?.session;
  // Tool calls sort slowest-first: "which call hung" is the actual question.
  const toolsByDuration = [...(detail?.tools ?? [])].sort(
    (a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0),
  );

  return (
    <Drawer
      opened={!!sessionId}
      onClose={onClose}
      position="right"
      size="min(1100px, 96vw)"
      title={
        <Group gap="sm">
          <Text fw={700}>Session</Text>
          <Code>{sessionId}</Code>
        </Group>
      }
      styles={{
        content: { background: '#07070a', color: 'rgba(255,255,255,0.9)' },
        header: { background: '#07070a', color: 'rgba(255,255,255,0.9)' },
      }}
    >
      {detail === undefined && <Text c="dimmed">Loading…</Text>}
      {detail === null && <Text c="dimmed">No session with that id.</Text>}

      {s && detail && (
        <Stack gap="md">
          <OpsStatStrip cols={4}>
            <OpsStat label="Builds" value={s.buildCount} tone="neutral" sublabel={stageLabel(s.buildStage)} />
            <OpsStat label="Tool calls" value={detail.toolStats.total} tone="neutral" />
            <OpsStat
              label="Failed calls"
              value={detail.toolStats.failed}
              tone={detail.toolStats.failed > 0 ? 'danger' : 'positive'}
            />
            <OpsStat
              label="Slowest call"
              value={fmtDuration(detail.toolStats.slowestMs)}
              tone={
                (detail.toolStats.slowestMs ?? 0) > 60_000
                  ? 'warning'
                  : 'neutral'
              }
              sublabel={`${fmtDuration(detail.toolStats.totalMs)} total`}
            />
          </OpsStatStrip>

          <OpsCard title="Session" subtitle={`${s.email ?? s.userId} · last active ${fmtDate(s.lastActivity)}`}>
            <Stack gap={6}>
              <Group gap="xs" wrap="wrap">
                <OpsBadge tone="info">{s.provider}</OpsBadge>
                <OpsBadge tone="neutral">{s.model}</OpsBadge>
                <OpsBadge tone="neutral">{s.projectType}</OpsBadge>
                <OpsBadge tone={s.buildCompleted ? 'positive' : 'warning'}>{s.state}</OpsBadge>
                {s.published && <OpsBadge tone="positive">published</OpsBadge>}
                {s.forkedFrom && <OpsBadge tone="neutral">forked</OpsBadge>}
              </Group>
              <Text size="xs" c="dimmed">
                Project <Code style={{ fontSize: 10 }}>{s.projectId}</Code>
                {s.projectSlug ? ` · ${s.projectSlug}` : ''}
                {s.projectStatus ? ` · ${s.projectStatus}` : ''} · {s.questionCount} clarifying
                question{s.questionCount === 1 ? '' : 's'}
              </Text>
              <Code block style={{ fontSize: 11, maxHeight: 120, overflow: 'auto' }}>
                {s.originalPrompt}
              </Code>
            </Stack>
          </OpsCard>

          <Tabs defaultValue="tools" keepMounted={false}>
            <Tabs.List>
              <Tabs.Tab value="tools">Tool calls</Tabs.Tab>
              <Tabs.Tab value="timeline">Build log</Tabs.Tab>
              <Tabs.Tab value="chat">Chat</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="tools" pt="sm">
              <OpsTable
                truncated={detail.truncated.tools}
                empty="No tool executions recorded for this session."
                head={
                  <Table.Tr>
                    <Table.Th>Result</Table.Th>
                    <Table.Th>Tool</Table.Th>
                    <Table.Th>Duration</Table.Th>
                    <Table.Th>Input</Table.Th>
                    <Table.Th>Output / error</Table.Th>
                    <Table.Th>When</Table.Th>
                  </Table.Tr>
                }
              >
                {toolsByDuration.map((t) => (
                  <Table.Tr key={t._id}>
                    <Table.Td>
                      <OpsBadge
                        tone={t.success === false ? 'danger' : t.success === true ? 'positive' : 'neutral'}
                      >
                        {t.success === false ? 'failed' : t.success === true ? 'ok' : 'unknown'}
                      </OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {t.toolName}
                      </Text>
                      {t.turnIndex !== null && (
                        <Text size="10px" c="dimmed">
                          turn {t.turnIndex}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600} c={(t.durationMs ?? 0) > 60_000 ? 'yellow' : undefined}>
                        {fmtDuration(t.durationMs)}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 220 }}>
                      <Text size="10px" c="dimmed" lineClamp={3}>
                        {t.inputSummary ?? '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 300 }}>
                      {t.errorMessage ? (
                        <Text size="10px" c="red" lineClamp={4}>
                          {t.errorMessage}
                        </Text>
                      ) : (
                        <Text size="10px" c="dimmed" lineClamp={3}>
                          {t.outputSummary ?? '—'}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="10px" c="dimmed">
                        {fmtDate(t.timestamp)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </Tabs.Panel>

            <Tabs.Panel value="timeline" pt="sm">
              <ScrollArea h={420} type="auto" offsetScrollbars>
                <Stack gap={4}>
                  {detail.logs.length === 0 && (
                    <Text size="xs" c="dimmed">
                      No build-log entries for this session.
                    </Text>
                  )}
                  {detail.logs.map((l) => (
                    <Group key={l._id} gap="sm" align="flex-start" wrap="nowrap">
                      <Text size="10px" c="dimmed" style={{ minWidth: 108, fontFamily: 'monospace' }}>
                        {fmtDate(l.timestamp)}
                      </Text>
                      <OpsBadge tone={toneForLogKind(l.kind)}>{l.kind}</OpsBadge>
                      <Text size="xs" style={{ flex: 1, wordBreak: 'break-word' }}>
                        {l.text}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              </ScrollArea>
              {detail.truncated.logs && (
                <Text size="xs" c="yellow" mt="xs">
                  Showing the 300 most recent entries only.
                </Text>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="chat" pt="sm">
              <ScrollArea h={420} type="auto" offsetScrollbars>
                <Stack gap="xs">
                  {detail.chat.length === 0 && (
                    <Text size="xs" c="dimmed">
                      No chat messages stored for this session.
                    </Text>
                  )}
                  {detail.chat.map((m) => (
                    <Stack key={m._id} gap={2}>
                      <Group gap={6}>
                        <OpsBadge tone={m.role === 'user' ? 'info' : 'neutral'}>{m.role}</OpsBadge>
                        <Text size="10px" c="dimmed">
                          {fmtDate(m.timestamp)}
                        </Text>
                      </Group>
                      <Code block style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>
                        {m.content}
                        {m.contentTruncated ? '\n… (truncated at 2000 chars)' : ''}
                      </Code>
                    </Stack>
                  ))}
                </Stack>
              </ScrollArea>
            </Tabs.Panel>
          </Tabs>
        </Stack>
      )}
    </Drawer>
  );
}
