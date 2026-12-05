'use client';

import { Modal, Stack, Text, Group, Button } from '@mantine/core';
import Link from 'next/link';

/**
 * Shown when the backend refuses a build for credits/turns. Standalone so
 * every surface that can receive a credit_limit error mounts it — Easy Mode
 * destructured the state and never rendered a modal (launch T1.1).
 */
export function CreditBlockedModal({
  opened,
  onClose,
  reason,
}: {
  opened: boolean;
  onClose: () => void;
  reason: string;
}) {
  return (
      <Modal
        opened={opened}
        onClose={onClose}
        title="Turn limit reached"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {reason}
          </Text>
          <Text size="xs" c="dimmed">
            A turn is one message to the AI to build or refine your app. Upgrade for a bigger monthly allowance{reason?.toLowerCase().includes('credit') ? ', or top up credits to keep going right now' : ''}.
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" size="xs" onClick={onClose}>
              Close
            </Button>
            {/* Top-up adds credits, not turns — only offer it on a credits block. */}
            {reason?.toLowerCase().includes('credit') && (
              <Button
                component={Link}
                href="/settings/billing"
                size="xs"
                variant="gradient"
                gradient={{ from: 'teal', to: 'green' }}
              >
                Top up credits
              </Button>
            )}
            <Button
              component={Link}
              href="/pricing"
              size="xs"
              variant="gradient"
              gradient={{ from: 'blue', to: 'cyan' }}
            >
              View Plans
            </Button>
          </Group>
        </Stack>
      </Modal>
  );
}
