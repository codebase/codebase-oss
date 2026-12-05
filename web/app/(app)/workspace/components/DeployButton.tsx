'use client';

/**
 * DeployButton — workspace header dropdown for one-click deploy (Q-8).
 *
 * Visible when the current project's previewState.status === 'ready'
 * (aligns with the qaReady signal the success-gated turn debit uses).
 * Disabled with a tooltip otherwise so the button never ships a broken
 * build. Clicking a provider opens DeployModal; a ✓ next to a provider
 * means the user has already authorized it.
 */
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ActionIcon, Button, Group, Menu, Modal, Stack, Tooltip, Text } from '@mantine/core';
import { IconRocket, IconCheck } from '@tabler/icons-react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { isAnonymousUser } from '../utils';
import { DeployModal } from './DeployModal';
import { deployGate, deployTooltip } from './deployGate';
import { useOptionalWorkspace } from '../contexts/WorkspaceContext';

export interface DeployButtonProps {
  userId: string;
  projectId: string;
  qaReady: boolean;
  baseMode?: boolean;
}

type Provider = 'vercel' | 'netlify' | 'codebase';

export function DeployButton({ userId, projectId, qaReady, baseMode = false }: DeployButtonProps) {
  const [open, setOpen] = useState<Provider | null>(null);
  const canReadConnections = !isAnonymousUser(userId);
  const connections = useQuery(
    api.deploy.listConnections,
    canReadConnections ? {} : 'skip',
  );
  const accountSettings = useQuery(
    api.accountSettings.get,
    userId ? { externalId: userId } : 'skip',
  );
  const connected = useMemo(() => {
    const set = new Set<string>();
    for (const row of connections ?? []) set.add(row.provider);
    // First-party Codebase deploys do not require a separate OAuth link.
    set.add('codebase');
    return set;
  }, [connections]);

  const isBypassUser = userId === 'dev-settings-bypass' || userId.startsWith('qa-');
  const billingReady = isBypassUser || accountSettings !== undefined;
  const billing = accountSettings?.billing;
  // Mirrors the backend rule (publishGate.isPublishEntitled): a paid plan, or a
  // free account holding purchased credits (x402 or a Stripe top-up).
  const paidFeaturesAllowed = isBypassUser
    || (billing?.billingStatus === 'active' && (billing.planId !== 'free' || (billing.purchasedCredits ?? 0) > 0));
  const gate = deployGate({ anonymous: !canReadConnections, qaReady, billingReady, paidFeaturesAllowed });
  const disabled = gate === 'disabled';
  const tooltipLabel = deployTooltip(gate, { qaReady, baseMode });
  const router = useRouter();
  const workspace = useOptionalWorkspace();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const openOrExplain = (provider?: Provider) => {
    if (gate === 'sign-in') {
      workspace?.setAuthModalReason('deploy-requires-auth');
      workspace?.setShowAuthModal(true);
    } else if (gate === 'upgrade') {
      setUpgradeOpen(true);
    } else if (gate === 'open' && provider) {
      setOpen(provider);
    }
  };

  const upgradeModal = (
    <Modal
      opened={upgradeOpen}
      onClose={() => setUpgradeOpen(false)}
      title="Deploy is on paid plans"
      centered
      size="sm"
    >
      <Stack gap="md">
        <Text size="sm">
          Your build is ready. Putting it on a live URL, on Codebase, Vercel or Netlify, is part of the paid plans.
          Your project stays here either way.
        </Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="subtle" color="gray" onClick={() => setUpgradeOpen(false)}>Not now</Button>
          <Button data-testid="deploy-see-plans" onClick={() => router.push('/pricing')}>See plans</Button>
        </Group>
      </Stack>
    </Modal>
  );

  const modal = open ? (
    <DeployModal
      provider={open}
      userId={userId}
      projectId={projectId}
      connected={connected.has(open)}
      baseApp={baseMode}
      onClose={() => setOpen(null)}
    />
  ) : null;

  if (baseMode) {
    return (
      <>
        <Tooltip label={tooltipLabel} withArrow>
          <ActionIcon
            className="easy-viewport-btn"
            variant="subtle"
            disabled={disabled}
            aria-label="Publish to Base"
            data-testid="publish-base"
            onClick={() => openOrExplain('codebase')}
          >
            <IconRocket size={14} />
          </ActionIcon>
        </Tooltip>
        {modal}
        {upgradeModal}
      </>
    );
  }

  return (
    <>
      <Menu shadow="md" width={220} position="bottom-end" disabled={gate !== 'open'}>
        <Tooltip label={tooltipLabel} withArrow>
          <Menu.Target>
            <ActionIcon
              radius="md" variant="subtle" size="sm" color={disabled ? 'gray' : 'teal'}
              disabled={disabled}
              aria-label={tooltipLabel}
              data-testid="deploy-button"
              data-deploy-gate={gate}
              onClick={gate === 'open' ? undefined : () => openOrExplain()}
            >
              <IconRocket size={14} />
            </ActionIcon>
          </Menu.Target>
        </Tooltip>
        <Menu.Dropdown>
          <Menu.Label>Deploy to</Menu.Label>
          <Menu.Item
            leftSection={<IconCheck size={14} color="teal" />}
            onClick={() => setOpen('codebase')}
            data-testid="deploy-codebase"
          >
            <Text size="sm">Codebase</Text>
          </Menu.Item>
          <Menu.Item
            leftSection={connected.has('vercel') ? <IconCheck size={14} color="teal" /> : null}
            onClick={() => setOpen('vercel')}
            data-testid="deploy-vercel"
          >
            <Text size="sm">Vercel</Text>
          </Menu.Item>
          <Menu.Item
            leftSection={connected.has('netlify') ? <IconCheck size={14} color="teal" /> : null}
            onClick={() => setOpen('netlify')}
            data-testid="deploy-netlify"
          >
            <Text size="sm">Netlify</Text>
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {modal}
      {upgradeModal}
    </>
  );
}
