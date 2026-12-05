'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  List,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';

const LOCAL_DRAFT_KEY = 'codebase.workspace.localDraft';

export function WorkspaceLocalDevFallback() {
  const [draft, setDraft] = useState('');

  return (
    <Box
      style={{
        minHeight: '100dvh',
        padding: '32px 20px 48px',
        background:
          'radial-gradient(circle at top, rgba(46, 144, 250, 0.18), transparent 42%), linear-gradient(180deg, #0b1020 0%, #06080f 100%)',
      }}
    >
      <Stack gap="xl" maw={760} mx="auto">
        <Stack gap="sm">
          <Badge
            color="yellow"
            variant="light"
            data-testid="build-status"
            style={{ alignSelf: 'flex-start' }}
          >
            Local setup required
          </Badge>
          <Title order={1} c="white">
            Finish local workspace setup
          </Title>
          <Text c="dimmed" maw={640}>
            This checkout reached the workspace route, but the live builder is still blocked
            because <Code>NEXT_PUBLIC_CONVEX_URL</Code> is missing. The full workspace uses
            Convex-backed state before the first build starts.
          </Text>
        </Stack>

        <Alert color="blue" variant="light" title="What to fix before the real builder loads">
          <List spacing="xs" size="sm">
            <List.Item>
              Copy <Code>web/.env.example</Code> to <Code>web/.env.local</Code> if needed.
            </List.Item>
            <List.Item>
              Set <Code>NEXT_PUBLIC_CONVEX_URL</Code> (and usually <Code>CONVEX_SELF_HOSTED_URL</Code>)
              in <Code>web/.env.local</Code>.
            </List.Item>
            <List.Item>
              Start the full local stack with <Code>cd web &amp;&amp; npm run dev:all</Code>.
            </List.Item>
          </List>
        </Alert>

        <Stack gap="sm">
          <Text fw={700} c="white">
            Draft your prompt while services come up
          </Text>
          <Textarea
            data-testid="chat-input"
            label="Prompt draft"
            minRows={8}
            autosize
            value={draft}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setDraft(next);
              try {
                window.localStorage.setItem(LOCAL_DRAFT_KEY, next);
              } catch {
                // Ignore storage failures in private browsing or tests.
              }
            }}
            placeholder="Describe the app you want to build once Convex is configured."
            styles={{
              input: {
                background: 'rgba(7, 12, 24, 0.92)',
                color: 'white',
                borderColor: 'rgba(94, 108, 132, 0.55)',
              },
              label: { color: 'white' },
            }}
          />
          <Group justify="space-between" align="center">
            <Text size="sm" c="dimmed">
              The prompt box is available, but sending is paused until the Convex URL is configured.
            </Text>
            <Button data-testid="send-button" disabled>
              Connect Convex to build
            </Button>
          </Group>
        </Stack>

        <Group gap="md">
          <Button component={Link} href="/docs/quickstart" variant="light">
            Read quickstart docs
          </Button>
        </Group>
      </Stack>
    </Box>
  );
}
