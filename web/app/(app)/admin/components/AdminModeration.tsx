'use client';

import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { Stack, Tabs } from '@mantine/core';
import { IconBulb, IconWorldWww } from '@tabler/icons-react';
import { OpsGate, OpsHeader } from './AdminOps';
import { useAdminParam } from './useAdminViewState';
import { SitesTab } from '../moderation/_tabs/SitesTab';
import { PromptsTab } from '../moderation/_tabs/PromptsTab';

const TABS = ['sites', 'prompts'] as const;

export function AdminModeration() {
  const externalId = useAdminCallerId();
  const [tab, setTab] = useAdminParam('tab', 'sites', TABS);

  return (
    <Stack gap="md">
      <OpsHeader
        title="Moderation"
        description="Takedown for the content we host publicly — user-authored sites on our domains and the public prompt catalogue."
      />

      <OpsGate signedIn={!!externalId} loading={false} />

      <Tabs value={tab} onChange={(v) => setTab((v ?? 'sites') as (typeof TABS)[number])} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="sites" leftSection={<IconWorldWww size={14} />}>
            Published sites
          </Tabs.Tab>
          <Tabs.Tab value="prompts" leftSection={<IconBulb size={14} />}>
            Public prompts
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="sites" pt="md">
          <SitesTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="prompts" pt="md">
          <PromptsTab externalId={externalId} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
