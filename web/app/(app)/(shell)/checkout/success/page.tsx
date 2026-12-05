'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Container, Paper, Stack, Text, Title, Group } from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';

export default function CheckoutSuccessPage() {
  return (
    <Suspense fallback={null}>
      <SuccessInner />
    </Suspense>
  );
}

function SuccessInner() {
  const params = useSearchParams();
  const subId = params?.get('subscription_id');
  const paymentStatus = params?.get('redirect_status'); // Stripe appends this on return
  const failed = paymentStatus && paymentStatus !== 'succeeded';

  return (
    <>
      <Container size="sm" py="xl">
        <Paper p="xl" radius="md" withBorder>
          <Stack align="center" gap="md" py="md">
            <IconCircleCheck size={48} color={failed ? '#ef4444' : '#3b82f6'} />
            <Title order={3}>
              {failed ? 'Payment not completed' : 'You\'re in.'}
            </Title>
            <Text size="sm" c="dimmed" ta="center">
              {failed
                ? 'Something went wrong confirming your payment. Try again from /pricing or contact support.'
                : 'Your subscription is being provisioned — credits land in your account within a few seconds.'}
            </Text>
            {subId && !failed && (
              <Text size="10px" c="dimmed">Reference: {subId}</Text>
            )}
            <Group gap="sm" mt="md">
              <Button component={Link} href="/workspace" color="blue">Go to workspace</Button>
              <Button component={Link} href="/settings" variant="light">View billing</Button>
            </Group>
          </Stack>
        </Paper>
      </Container>
    </>
  );
}
