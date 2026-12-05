'use client';

/**
 * Workspace-level error boundary.
 *
 * Catches runtime errors within /workspace/* routes without taking down
 * the entire app. Offers a "Try Again" reset, a "New Session" escape
 * hatch, and a link back home. Reports to Sentry when available.
 */
import { useEffect, useMemo, useState } from 'react';
import { Container, Text, Button, Group, Stack, Box } from '@mantine/core';
import { IconRefresh, IconArrowLeft, IconCode, IconCopy, IconCheck } from '@tabler/icons-react';
import Link from 'next/link';
import * as Sentry from '@sentry/nextjs';
import {
  isChunkLoadError,
  reloadOnceForStaleChunk,
} from '@/lib/chunkLoadRecovery';

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkLoadError = isChunkLoadError(error);

  const fingerprint = useMemo(() => {
    if (error?.digest) return error.digest;
    const rand = Math.random().toString(36).slice(2, 8);
    return `WS-${Date.now().toString(36)}-${rand}`;
  }, [error?.digest]);

  const [copied, setCopied] = useState(false);
  const copyDetails = () => {
    const block = [
      `ref: ${fingerprint}`,
      `name: ${error?.name || 'Error'}`,
      `message: ${error?.message || '(no message)'}`,
      `route: ${typeof window !== 'undefined' ? window.location.pathname + window.location.search : ''}`,
      `time: ${new Date().toISOString()}`,
      error?.stack ? `stack: ${error.stack.split('\n').slice(0, 6).join(' | ')}` : '',
    ].filter(Boolean).join('\n');
    try {
      navigator.clipboard?.writeText(block);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  useEffect(() => {
    try { Sentry.captureException(error, { tags: { ref: fingerprint } }); } catch { /* sentry not configured */ }
  }, [error, fingerprint]);

  useEffect(() => {
    if (chunkLoadError) {
      reloadOnceForStaleChunk({ source: 'workspace-error-boundary' });
    }
  }, [chunkLoadError]);

  return (
    <Box
      role="alert"
      data-testid="workspace-error-boundary"
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#060010',
      }}
    >
      <Container size="sm">
        <Stack align="center" gap="lg" py="xl">
          <IconCode size={48} style={{ color: 'rgba(59,130,246,0.5)' }} />

          <Text
            ta="center"
            style={{
              fontSize: 'clamp(1.5rem, 4vw, 2.5rem)',
              fontWeight: 700,
              lineHeight: 1.1,
              color: 'rgba(255,255,255,0.9)',
            }}
          >
            {chunkLoadError ? 'Workspace update ready' : 'Workspace error'}
          </Text>

          <Text size="sm" ta="center" maw={400} style={{ color: 'rgba(255,255,255,0.4)', lineHeight: 1.6 }}>
            {chunkLoadError
              ? 'The workspace code changed while this tab was open. We are reloading once to fetch the latest bundle; your project and chat history are safe.'
              : 'Something went wrong in the workspace. Your project is safe — try reloading, or start a new session.'}
          </Text>

          {error?.message && (
            <Text
              size="xs"
              ff="monospace"
              ta="center"
              maw={500}
              style={{
                color: 'rgba(239,68,68,0.6)',
                background: 'rgba(239,68,68,0.06)',
                padding: '8px 12px',
                borderRadius: 6,
                border: '1px solid rgba(239,68,68,0.12)',
                wordBreak: 'break-word',
              }}
            >
              {error.message.slice(0, 200)}
            </Text>
          )}

          <Group gap="xs" align="center">
            <Text size="xs" ff="monospace" style={{ color: 'rgba(255,255,255,0.35)' }}>
              ref: {fingerprint}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              onClick={copyDetails}
              leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
              styles={{ root: { color: 'rgba(255,255,255,0.5)', fontWeight: 500 } }}
            >
              {copied ? 'Copied' : 'Copy details'}
            </Button>
          </Group>

          <Group gap="sm" mt="md">
            <Button
              {...(chunkLoadError
                ? {
                  onClick: () => reloadOnceForStaleChunk({
                    force: true,
                    source: 'workspace-route-reload-button',
                  }),
                }
                : { onClick: reset })}
              leftSection={<IconRefresh size={16} />}
              radius="xl"
              size="md"
              styles={{
                root: {
                  background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
                  border: 'none',
                  fontWeight: 600,
                },
              }}
            >
              {chunkLoadError ? 'Reload app' : 'Try Again'}
            </Button>
            <Button
              component={Link}
              href="/workspace"
              variant="default"
              leftSection={<IconCode size={16} />}
              radius="xl"
              size="md"
              styles={{
                root: {
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.7)',
                  fontWeight: 500,
                },
              }}
            >
              New Session
            </Button>
            <Button
              component={Link}
              href="/"
              variant="default"
              leftSection={<IconArrowLeft size={16} />}
              radius="xl"
              size="md"
              styles={{
                root: {
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.7)',
                  fontWeight: 500,
                },
              }}
            >
              Go Home
            </Button>
          </Group>
        </Stack>
      </Container>
    </Box>
  );
}
