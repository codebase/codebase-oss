'use client';

import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { Stack } from '@mantine/core';
import { OpsGate, OpsHeader } from './AdminOps';
import { DomainsTab } from '../delivery/_tabs/DomainsTab';

export function AdminDelivery() {
  const externalId = useAdminCallerId();

  return (
    <Stack gap="md">
      <OpsHeader
        title="Delivery"
        description="The hostnames we operate. Our own cron is the actor here, so a stuck CNAME verification is ours to requeue; provider deploy history lives in the provider's own dashboard."
      />

      <OpsGate signedIn={!!externalId} loading={false} />

      <DomainsTab externalId={externalId} />
    </Stack>
  );
}
