'use client';

import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { Stack, Tabs } from '@mantine/core';
import { IconKey, IconLink, IconPlugConnected } from '@tabler/icons-react';
import { OpsGate, OpsHeader } from './AdminOps';
import { useAdminParam } from './useAdminViewState';
import { ApiKeysTab } from '../access/_tabs/ApiKeysTab';
import { OauthClientsTab } from '../access/_tabs/OauthClientsTab';
import { ShareLinksTab } from '../access/_tabs/ShareLinksTab';

const TABS = ['keys', 'oauth', 'share'] as const;

export function AdminAccess() {
  const externalId = useAdminCallerId();
  const [tab, setTab] = useAdminParam('tab', 'keys', TABS);

  return (
    <Stack gap="md">
      <OpsHeader
        title="Access"
        description="Everything that grants API access on a user's behalf — personal keys, OAuth integrations, workspace share links — with a platform-side revoke for each. Secret material is never returned to this panel; you can identify and kill a credential here, not read it."
      />

      <OpsGate signedIn={!!externalId} loading={false} />

      <Tabs value={tab} onChange={(v) => setTab((v ?? 'keys') as (typeof TABS)[number])} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="keys" leftSection={<IconKey size={14} />}>
            API keys
          </Tabs.Tab>
          <Tabs.Tab value="oauth" leftSection={<IconPlugConnected size={14} />}>
            OAuth clients
          </Tabs.Tab>
          <Tabs.Tab value="share" leftSection={<IconLink size={14} />}>
            Share links
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="keys" pt="md">
          <ApiKeysTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="oauth" pt="md">
          <OauthClientsTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="share" pt="md">
          <ShareLinksTab externalId={externalId} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
