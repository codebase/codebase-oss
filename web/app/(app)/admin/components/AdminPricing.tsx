'use client';

import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { Stack, Tabs, Text, Title } from '@mantine/core';
import { IconCurrencyDollar, IconTag } from '@tabler/icons-react';
import { useAdminParam } from './useAdminViewState';
import { ModelsTab } from '../pricing/_tabs/ModelsTab';
import { PlansTab } from '../pricing/_tabs/PlansTab';
import { ConfigTab } from '../pricing/_tabs/ConfigTab';
import { FaqTab } from '../pricing/_tabs/FaqTab';

const TABS = ['plans', 'models', 'config', 'faq'] as const;
type Tab = (typeof TABS)[number];

// Promo/hero copy and the FAQ are a CMS for a page that will not change
// until there is traffic to A/B against. The tabs stay routable by URL
// (?tab=config, ?tab=faq) but are not offered in the tab list.
const DEFERRED_TABS: ReadonlySet<Tab> = new Set<Tab>(['config', 'faq']);

export function AdminPricing() {
  const externalId = useAdminCallerId();
  const [tab, setTab] = useAdminParam('tab', 'plans', TABS);

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Finance · Pricing</Title>
        <Text size="sm" c="dimmed">
          What renders on the public /pricing page: tier cards and model retail. Every mutation is
          audit-logged.
        </Text>
      </div>

      <Tabs value={tab} onChange={(v) => setTab((v ?? 'plans') as Tab)} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="plans" leftSection={<IconTag size={14} />}>
            Plans
          </Tabs.Tab>
          <Tabs.Tab value="models" leftSection={<IconCurrencyDollar size={14} />}>
            Models
          </Tabs.Tab>
          {DEFERRED_TABS.has(tab) && <Tabs.Tab value={tab}>{tab === 'config' ? 'Promo / Copy' : 'FAQ'}</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="plans" pt="md">
          <PlansTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="models" pt="md">
          <ModelsTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="config" pt="md">
          <ConfigTab externalId={externalId} />
        </Tabs.Panel>
        <Tabs.Panel value="faq" pt="md">
          <FaqTab externalId={externalId} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
