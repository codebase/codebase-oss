import { Suspense } from 'react';
import { Box, Container, Loader, Stack, Text } from '@mantine/core';
import { CheckoutClient } from './CheckoutClient';

export const metadata = {
  title: 'Checkout · Codebase',
  description: 'Complete your subscription',
};

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <Container size="lg" py="xl">
          <Stack align="center" gap="sm" py={80}>
            <Loader size="sm" />
            <Text size="sm" c="dimmed">Loading checkout…</Text>
          </Stack>
        </Container>
      }
    >
      <Box style={{ minHeight: '100vh' }}>
        <CheckoutClient />
      </Box>
    </Suspense>
  );
}
