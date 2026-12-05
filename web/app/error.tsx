'use client';

/**
 * Route-level error boundary (Q-47).
 *
 * Rendered by Next.js App Router for runtime errors that bubble out of any
 * route segment. Reports to Sentry, surfaces a branded UI, and offers a
 * `reset()` action so the user can attempt recovery in-place.
 */
import { useEffect, useMemo, useState } from 'react';
import { Container, Text, Button, Group, Stack, Box } from '@mantine/core';
import { IconRefresh, IconArrowLeft, IconCopy, IconCheck } from '@tabler/icons-react';
import Link from 'next/link';
import { contactMailto } from '@/lib/publicUrls';
import * as Sentry from '@sentry/nextjs';
import { isChunkLoadError, reloadOnceForStaleChunk } from '@/lib/chunkLoadRecovery';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkLoadError = isChunkLoadError(error);

  // Always have *some* fingerprint, even when Next.js doesn't generate a
  // digest (typical in dev). Without this users see "Something went wrong"
  // and have nothing to paste in a support thread.
  const fingerprint = useMemo(() => {
    if (error?.digest) return error.digest;
    const rand = Math.random().toString(36).slice(2, 8);
    return `LOC-${Date.now().toString(36)}-${rand}`;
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
      reloadOnceForStaleChunk({ source: 'root-error-boundary' });
    }
  }, [chunkLoadError]);

  return (
    <Box
      role="alert"
      data-testid="error-boundary-page"
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#060010',
        overflow: 'hidden',
        zIndex: 10,
      }}
    >
      {/* Ambient glow — mirrors Easy Mode aurora */}
      <div
        aria-hidden
        style={{
          position: 'absolute',
          width: '120%',
          height: '120%',
          top: '-10%',
          left: '-10%',
          background: 'radial-gradient(ellipse at 40% 30%, rgba(59,130,246,0.12) 0%, transparent 60%), radial-gradient(ellipse at 65% 70%, rgba(139,92,246,0.08) 0%, transparent 55%)',
          pointerEvents: 'none',
        }}
      />

      <Container size="sm" style={{ position: 'relative', zIndex: 1 }}>
        <Stack align="center" gap="lg" py="xl">

          {/* Brand mark — C favicon + wordmark */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 4 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span style={{
              fontSize: 22,
              fontWeight: 600,
              letterSpacing: '-0.02em',
              color: 'rgba(255,255,255,0.99)',
              position: 'relative',
              marginLeft: -4,
              marginTop: 5,
            }}>
              odebase
            </span>
          </div>

          {/* Headline */}
          <Text
            component="div"
            ta="center"
            style={{
              fontSize: 'clamp(2rem, 6vw, 3.5rem)',
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: '-0.03em',
              color: 'rgba(255,255,255,0.92)',
            }}
          >
            {chunkLoadError ? 'App update ready' : 'Something went wrong'}
          </Text>

          {/* Subtitle */}
          <Text size="sm" ta="center" maw={420} style={{ color: 'rgba(255,255,255,0.4)', lineHeight: 1.6 }}>
            {chunkLoadError
              ? 'The workspace shell updated while this tab was open. We are reloading once to fetch the latest app bundle; your project state is safe.'
              : "We've been notified and are looking into it. You can try again, or pick another destination below."}
          </Text>

          {error?.message && (
            <Text
              size="xs"
              ff="monospace"
              ta="center"
              maw={520}
              style={{
                color: 'rgba(239,68,68,0.7)',
                background: 'rgba(239,68,68,0.06)',
                padding: '8px 12px',
                borderRadius: 6,
                border: '1px solid rgba(239,68,68,0.15)',
                wordBreak: 'break-word',
              }}
            >
              {error.name && error.name !== 'Error' ? `${error.name}: ` : ''}
              {error.message.slice(0, 240)}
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

          {/* Action buttons — glassmorphic style */}
          <Group gap="sm" mt="md">
            <Button
              onClick={chunkLoadError
                ? () => reloadOnceForStaleChunk({ source: 'root-error-button', force: true })
                : reset}
              leftSection={<IconRefresh size={16} />}
              radius="xl"
              size="md"
              styles={{
                root: {
                  background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
                  border: 'none',
                  boxShadow: '0 2px 12px rgba(59,130,246,0.3)',
                  fontWeight: 600,
                  transition: 'all 0.2s ease',
                  '&:hover': {
                    background: 'linear-gradient(135deg, #60a5fa, #a78bfa)',
                    boxShadow: '0 4px 20px rgba(59,130,246,0.4)',
                    transform: 'translateY(-1px)',
                  },
                },
              }}
            >
              {chunkLoadError ? 'Reload app' : 'Try Again'}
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
                  backdropFilter: 'blur(12px)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: 'rgba(255,255,255,0.7)',
                  fontWeight: 500,
                  transition: 'all 0.2s ease',
                  '&:hover': {
                    background: 'rgba(255,255,255,0.1)',
                    borderColor: 'rgba(255,255,255,0.2)',
                    color: '#fff',
                    transform: 'translateY(-1px)',
                  },
                },
              }}
            >
              Go Home
            </Button>
          </Group>

          {/* Footer links */}
          <Group gap="md" mt="sm" justify="center">
            <Text component={Link} href="/workspace" size="sm" style={{ color: 'rgba(255,255,255,0.35)', transition: 'color 0.15s', textDecoration: 'none' }}>
              Workspace
            </Text>
            <Text size="sm" aria-hidden style={{ color: 'rgba(255,255,255,0.15)' }}>·</Text>
            <Text component="a" href={contactMailto()} size="sm" style={{ color: 'rgba(255,255,255,0.35)', transition: 'color 0.15s', textDecoration: 'none' }}>
              Support
            </Text>
          </Group>
        </Stack>
      </Container>
    </Box>
  );
}
