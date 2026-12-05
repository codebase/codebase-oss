'use client';

/**
 * 404 — Not Found page (Q-47 + Q-47b).
 *
 * Branded standalone page. Aurora + Particles background layers are
 * pointer-events:none and rendered behind the content, so they don't
 * interfere with link targets or unit tests. Keep the static copy
 * intact so the existing a11y/copy tests continue to assert on it.
 */
import { Container, Text, Button, Group, Stack, Box } from '@mantine/core';
import { IconArrowLeft, IconCode } from '@tabler/icons-react';
import Link from 'next/link';
import { contactMailto } from '@/lib/publicUrls';
import { GradientText, Aurora, Particles } from '@/components/effects';

export default function NotFound() {
  return (
    <Box
      role="main"
      data-testid="not-found-page"
      style={{
        position: 'relative',
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at 50% 20%, #1a1d29 0%, #0a0c14 60%)',
        overflow: 'hidden',
      }}
    >
      <Aurora
        colorStops={['#3b82f6', '#8b5cf6', '#06b6d4']}
        speed={0.6}
        blend={0.45}
        brightness={0.35}
      />
      <Particles count={36} color="rgba(139, 92, 246, 0.28)" speed={0.35} size={2} />
      <Container size="sm" style={{ position: 'relative', zIndex: 1 }}>
        <Stack align="center" gap="lg" py="xl">
          <Text component="div" style={{ fontSize: 'clamp(5rem, 15vw, 10rem)', fontWeight: 900, lineHeight: 1 }}>
            <GradientText>404</GradientText>
          </Text>

          <Text size="xl" fw={600} c="white" ta="center">
            This page doesn&apos;t exist.
          </Text>
          <Text size="md" c="dimmed" ta="center" maw={420}>
            The link may be broken, or the page may have moved. Pick a destination below to keep building.
          </Text>

          <Group gap="sm" mt="md">
            <Button
              component={Link}
              href="/"
              variant="default"
              leftSection={<IconArrowLeft size={16} />}
            >
              Go Home
            </Button>
            <Button
              component={Link}
              href="/workspace"
              leftSection={<IconCode size={16} />}
            >
              Open Workspace
            </Button>
          </Group>

          <Group gap="md" mt="sm" justify="center">
            <Text component={Link} href="/gallery" size="sm" c="blue.4">
              Gallery
            </Text>
            <Text c="dimmed" size="sm" aria-hidden>·</Text>
            <Text component="a" href={contactMailto()} size="sm" c="blue.4">
              Support
            </Text>
          </Group>
        </Stack>
      </Container>
    </Box>
  );
}
