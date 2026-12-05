'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Box, Button, Checkbox, Code, CopyButton, Group, Modal, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput, useMantineColorScheme } from '@mantine/core';
import { IconAlertCircle, IconCheck, IconCopy, IconExternalLink, IconKey, IconPencil, IconRefresh, IconTrash } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';
import { keyBudgetState, keyUsageSummary, parseBudgetInput, type KeyBudgetState } from './apiKeyBudget';

type ApiKeyRecord = {
  prefix: string;
  name: string;
  scopes: string[];
  environment: 'live' | 'test';
  lastUsedAt: number | null;
  expiresAt: number | null;
  createdAt: number;
  budgetCredits?: number | null;
  creditsSpent?: number;
  creditsRemaining?: number | null;
  buildCount?: number;
  lastBuildAt?: number | null;
  // An app connected over OAuth (claude.ai / ChatGPT MCP connector).
  connectedApp?: boolean;
};

/** Owner-made keys and OAuth-connected apps, listed in separate sections. */
export function splitConnectedApps<T extends { connectedApp?: boolean }>(records: T[]) {
  return {
    apiKeys: records.filter((record) => !record.connectedApp),
    connectedApps: records.filter((record) => record.connectedApp === true),
  };
}

const BUDGET_BADGE: Record<KeyBudgetState, { color: string; label: string } | null> = {
  unlimited: null,
  ok: null,
  low: { color: 'yellow', label: 'limit nearly used' },
  exhausted: { color: 'red', label: 'limit reached' },
};

type RevealedKeyState = {
  mode: 'created' | 'rotated';
  name: string;
  prefix: string;
  rawKey: string;
};

const API_KEYS_DOCS_URL = '/docs/api';

// admin:* and chat:admin are left out: POST /api/v1/api-keys refuses them to
// a browser session for every account, admins included (only an admin:* key
// can mint them), so offering them here could only end in a 403.
export const GRANTABLE_SCOPE_OPTIONS = [
  { value: 'projects:read', label: 'Projects read', description: 'Read project metadata and files.' },
  { value: 'projects:write', label: 'Projects write', description: 'Create and update project-backed sessions.' },
  { value: 'builds:read', label: 'Builds read', description: 'Check build progress and get a private preview link to share with you.' },
  { value: 'builds:write', label: 'Builds write', description: 'Start, retry, and stop builds. Cannot publish anything.' },
  { value: 'deploys:read', label: 'Deploys read', description: 'Read deploy status and history.' },
  { value: 'deploys:write', label: 'Publish to the web', description: 'Put your projects live on a public URL (Codebase hosting, Vercel, Netlify, and others). Only grant this to tools you trust to publish for you.' },
  { value: 'gallery:read', label: 'Gallery read', description: 'Read gallery resources.' },
  { value: 'gallery:write', label: 'Publish to the gallery', description: 'List your projects in the public Codebase gallery.' },
  { value: 'billing:read', label: 'Billing read', description: 'Read plan and billing state.' },
  { value: 'billing:write', label: 'Billing write', description: 'Open checkout and the billing portal.' },
  { value: 'chat:read', label: 'Chat read', description: 'Read chat/session history.' },
  { value: 'chat:write', label: 'Chat write', description: 'Post chat messages and session inputs.' },
] as const;

const EXPIRY_OPTIONS = [
  { value: 'never', label: 'Never expires' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
];

function formatTimestamp(value: number | null): string {
  if (!value) return 'Never';
  return new Date(value).toLocaleString();
}

function formatLastUsed(value: number | null): string {
  if (!value) return 'Not used yet';
  return new Date(value).toLocaleString();
}

export function apiKeyLifecycle(expiresAt: number | null, now = Date.now()): 'active' | 'expired' {
  return expiresAt !== null && expiresAt <= now ? 'expired' : 'active';
}

export function ApiKeysPanel({ isBypassSession }: { isBypassSession: boolean }) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);
  const shellBorder = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
  const mutedSurface = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)';

  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<'live' | 'test'>('live');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(['projects:read']);
  const [expiry, setExpiry] = useState<string>('90');
  const [budget, setBudget] = useState('');
  const [editingKey, setEditingKey] = useState<ApiKeyRecord | null>(null);
  const [budgetDraft, setBudgetDraft] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyPrefix, setBusyPrefix] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<RevealedKeyState | null>(null);

  const inputStyles = {
    input: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#fff',
      border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)'}`,
      color: isDark ? '#f3f3f3' : '#111',
      borderRadius: 8,
    },
    label: {
      fontSize: 13,
      fontWeight: 500,
      marginBottom: 6,
      color: isDark ? '#c8c8c8' : '#333',
    },
  };

  const loadKeys = useCallback(async () => {
    if (isBypassSession) {
      setKeys([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await backendFetch(`${getBackendHttpBase()}/api/v1/api-keys`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
      }

      setKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load API keys');
    } finally {
      setLoading(false);
    }
  }, [isBypassSession]);

  useEffect(() => {
    void loadKeys();
  }, [isBypassSession, loadKeys]);

  const handleCreate = async () => {
    if (isBypassSession) {
      notifications.show({
        color: 'yellow',
        title: 'Preview mode',
        message: 'API keys require a signed-in account.',
      });
      return;
    }

    if (!name.trim()) {
      notifications.show({
        color: 'red',
        title: 'Name required',
        message: 'Give this key a label so you can identify it later.',
      });
      return;
    }

    if (selectedScopes.length === 0) {
      notifications.show({
        color: 'red',
        title: 'Scope required',
        message: 'Choose at least one scope.',
      });
      return;
    }

    const parsedBudget = parseBudgetInput(budget);
    if ('error' in parsedBudget) {
      notifications.show({ color: 'red', title: 'Invalid spending limit', message: parsedBudget.error });
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        scopes: selectedScopes,
        environment,
      };

      if (parsedBudget.value !== null) {
        payload.budgetCredits = parsedBudget.value;
      }

      if (expiry !== 'never') {
        payload.expiresInDays = Number(expiry);
      }

      const response = await backendFetch(`${getBackendHttpBase()}/api/v1/api-keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Create failed (${response.status})`);
      }

      setRevealedKey({
        mode: 'created',
        name: typeof data.name === 'string' ? data.name : name.trim(),
        prefix: typeof data.prefix === 'string' ? data.prefix : '',
        rawKey: typeof data.key === 'string' ? data.key : '',
      });
      setName('');
      setEnvironment('live');
      setSelectedScopes(['projects:read']);
      setExpiry('90');
      setBudget('');
      notifications.show({
        color: 'green',
        title: 'API key created',
        message: 'The raw key is shown once. Copy it before closing the dialog.',
      });
      await loadKeys();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Create failed',
        message: err instanceof Error ? err.message : 'Unable to create API key.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotate = async (prefix: string) => {
    if (!window.confirm(`Rotate API key ${prefix}? The current key will stop working.`)) {
      return;
    }

    setBusyPrefix(prefix);
    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/v1/api-keys/${encodeURIComponent(prefix)}/rotate`,
        { method: 'POST' },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Rotate failed (${response.status})`);
      }

      setRevealedKey({
        mode: 'rotated',
        name: keys.find((key) => key.prefix === prefix)?.name || prefix,
        prefix: typeof data.newPrefix === 'string' ? data.newPrefix : '',
        rawKey: typeof data.newKey === 'string' ? data.newKey : '',
      });
      notifications.show({
        color: 'green',
        title: 'API key rotated',
        message: 'Copy the replacement key now. The old key has been revoked.',
      });
      await loadKeys();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Rotate failed',
        message: err instanceof Error ? err.message : 'Unable to rotate API key.',
      });
    } finally {
      setBusyPrefix(null);
    }
  };

  const openBudgetEditor = (key: ApiKeyRecord) => {
    setEditingKey(key);
    setBudgetDraft(key.budgetCredits == null ? '' : String(key.budgetCredits));
  };

  const handleSaveBudget = async () => {
    if (!editingKey) return;
    const parsed = parseBudgetInput(budgetDraft);
    if ('error' in parsed) {
      notifications.show({ color: 'red', title: 'Invalid spending limit', message: parsed.error });
      return;
    }

    setSavingBudget(true);
    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/v1/api-keys/${encodeURIComponent(editingKey.prefix)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ budgetCredits: parsed.value }),
        },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Update failed (${response.status})`);
      }

      notifications.show({
        color: 'green',
        title: 'Spending limit updated',
        message: parsed.value === null
          ? `${editingKey.prefix} has no key limit now.`
          : `${editingKey.prefix} can spend up to ${parsed.value.toLocaleString('en-US')} credits in total.`,
      });
      setEditingKey(null);
      await loadKeys();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Update failed',
        message: err instanceof Error ? err.message : 'Unable to update the spending limit.',
      });
    } finally {
      setSavingBudget(false);
    }
  };

  const handleRevoke = async (prefix: string, appName?: string) => {
    const question = appName
      ? `Disconnect ${appName}? It loses access to your account immediately; to use it again, connect it again.`
      : `Revoke API key ${prefix}? This cannot be undone.`;
    if (!window.confirm(question)) {
      return;
    }

    setBusyPrefix(prefix);
    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/v1/api-keys/${encodeURIComponent(prefix)}`,
        { method: 'DELETE' },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Revoke failed (${response.status})`);
      }

      notifications.show({
        color: 'green',
        title: appName ? 'App disconnected' : 'API key revoked',
        message: appName ? `${appName} can no longer use your account.` : `${prefix} has been revoked.`,
      });
      await loadKeys();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Revoke failed',
        message: err instanceof Error ? err.message : 'Unable to revoke API key.',
      });
    } finally {
      setBusyPrefix(null);
    }
  };

  const { apiKeys, connectedApps } = splitConnectedApps(keys);

  return (
    <>
      <Modal
        opened={!!editingKey}
        onClose={() => setEditingKey(null)}
        title="Spending limit"
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed" style={{ lineHeight: 1.6 }}>
            The total credits builds started with {editingKey?.prefix} may spend. At the limit, new builds are refused and a running build stops with its files kept. Leave blank for no key limit.
          </Text>
          <Text size="sm">
            Spent so far: {editingKey ? keyUsageSummary(editingKey) : ''}
          </Text>
          <TextInput
            label="Limit (credits)"
            placeholder="No limit"
            inputMode="numeric"
            value={budgetDraft}
            onChange={(event) => setBudgetDraft(event.currentTarget.value)}
            disabled={savingBudget}
            styles={inputStyles}
          />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setEditingKey(null)} disabled={savingBudget}>
              Cancel
            </Button>
            <Button onClick={() => void handleSaveBudget()} loading={savingBudget}>
              Save limit
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!revealedKey}
        onClose={() => setRevealedKey(null)}
        title={revealedKey?.mode === 'rotated' ? 'Replacement API key' : 'New API key'}
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed" style={{ lineHeight: 1.6 }}>
            {revealedKey?.mode === 'rotated'
              ? 'The replacement key is shown once. Copy it now before you close this dialog.'
              : 'This raw API key will not be shown again. Copy it now and store it in your secret manager.'}
          </Text>
          <TextInput
            label="Label"
            value={revealedKey?.name || ''}
            readOnly
            styles={inputStyles}
          />
          <TextInput
            label="Prefix"
            value={revealedKey?.prefix || ''}
            readOnly
            styles={inputStyles}
          />
          <TextInput
            label="Raw key"
            value={revealedKey?.rawKey || ''}
            readOnly
            styles={inputStyles}
          />
          <CopyButton value={revealedKey?.rawKey || ''} timeout={1500}>
            {({ copied, copy }) => (
              <Button
                onClick={copy}
                leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
              >
                {copied ? 'Copied' : 'Copy raw key'}
              </Button>
            )}
          </CopyButton>
        </Stack>
      </Modal>

      <SettingsSection
        title="Create API key"
        description="Issue scoped credentials for the desktop app, CLI, and external automations without reusing your browser session."
      >
        <Stack gap="lg">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Text size="xs" c={tokens.textMuted}>
              Read the API-key docs before creating live automation credentials.
            </Text>
            <Button
              component="a"
              href={API_KEYS_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              size="xs"
              variant="subtle"
              leftSection={<IconExternalLink size={14} />}
            >
              API key docs
            </Button>
          </Group>

          {isBypassSession ? (
            <Alert color="yellow" title="Preview mode">
              API keys require a signed-in account. Dev and QA bypass sessions can review this screen but cannot mint credentials.
            </Alert>
          ) : null}

          <Box
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              border: `1px solid ${shellBorder}`,
              backgroundColor: mutedSurface,
            }}
          >
            <Group gap="xs" mb={6}>
              <IconKey size={16} color={tokens.accent} />
              <Text size="sm" fw={600}>
                Least-privilege guidance
              </Text>
            </Group>
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.65 }}>
              Use the smallest scope set that unblocks the integration, prefer expiring keys for tests, and rotate any key that appears in logs, screenshots, or local shell history.
            </Text>
          </Box>

          <SimpleGrid cols={{ base: 1, md: 4 }} spacing="md">
            <TextInput
              label="Label"
              placeholder="Desktop automation"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
            <Box>
              <Text size="sm" fw={500} mb={6} c={isDark ? '#c8c8c8' : '#333'}>
                Environment
              </Text>
              <SegmentedControl
                fullWidth
                aria-label="Environment"
                value={environment}
                onChange={(value) => setEnvironment(value as 'live' | 'test')}
                disabled={isBypassSession || submitting}
                data={[
                  { value: 'live', label: 'Live' },
                  { value: 'test', label: 'Test' },
                ]}
                styles={{
                  root: {
                    backgroundColor: mutedSurface,
                    border: `1px solid ${shellBorder}`,
                  },
                  label: {
                    fontWeight: 600,
                  },
                }}
              />
            </Box>
            <Select
              label="Expiry"
              value={expiry}
              onChange={(value) => setExpiry(value || '90')}
              data={EXPIRY_OPTIONS}
              allowDeselect={false}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
            <TextInput
              label="Spending limit (credits)"
              description="Total for builds this key starts. Blank = no limit."
              placeholder="No limit"
              inputMode="numeric"
              value={budget}
              onChange={(event) => setBudget(event.currentTarget.value)}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
          </SimpleGrid>

          <Box
            style={{
              border: `1px solid ${shellBorder}`,
              borderRadius: 12,
              padding: 14,
              backgroundColor: mutedSurface,
            }}
          >
            <Text size="sm" fw={600} mb={10}>
              Scopes
            </Text>
            <Checkbox.Group value={selectedScopes} onChange={setSelectedScopes}>
              <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
                {GRANTABLE_SCOPE_OPTIONS.map((scope) => (
                  <Checkbox
                    key={scope.value}
                    value={scope.value}
                    label={scope.label}
                    description={scope.description}
                    disabled={isBypassSession || submitting}
                  />
                ))}
              </SimpleGrid>
            </Checkbox.Group>
          </Box>

          <Group justify="space-between" align="center">
            <Text size="xs" c="dimmed">
              Raw keys are only shown once. Prefixes stay visible for audit and rotation.
            </Text>
            <Button onClick={handleCreate} loading={submitting} disabled={isBypassSession}>
              Create API key
            </Button>
          </Group>
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="API keys"
        description="Review active and expired credentials, scopes, spend against each key's limit, last use, and expiry before rotating or revoking them."
      >
        <Stack gap="md">
          <Group justify="space-between" align="center">
            <Text size="xs" c="dimmed">
              Keys in this list never expose the raw secret again.
            </Text>
            <Button
              variant="light"
              leftSection={<IconRefresh size={16} />}
              onClick={() => void loadKeys()}
              loading={loading}
            >
              Refresh
            </Button>
          </Group>

          {error ? (
            <Alert color="red" title="Unable to load API keys" icon={<IconAlertCircle size={16} />}>
              <Group justify="space-between" align="center" wrap="wrap">
                <Text size="sm">{error}</Text>
                <Button size="xs" variant="light" onClick={() => void loadKeys()}>
                  Retry
                </Button>
              </Group>
            </Alert>
          ) : null}

          {!error && !loading && apiKeys.length === 0 ? (
            <Box
              style={{
                padding: '18px 16px',
                borderRadius: 12,
                border: `1px dashed ${shellBorder}`,
                backgroundColor: mutedSurface,
              }}
            >
              <Text size="sm" fw={600}>
                No API keys yet
              </Text>
              <Text size="xs" c="dimmed" mt={6} style={{ lineHeight: 1.6 }}>
                Create a scoped key above for the desktop app, CLI automation, or external deploy integrations.
              </Text>
            </Box>
          ) : null}

          {apiKeys.map((key) => {
            const isBusy = busyPrefix === key.prefix;
            const lifecycle = apiKeyLifecycle(key.expiresAt);
            const budgetBadge = BUDGET_BADGE[keyBudgetState(key)];

            return (
              <Box
                key={key.prefix}
                style={{
                  border: `1px solid ${shellBorder}`,
                  borderRadius: 14,
                  padding: 16,
                  backgroundColor: mutedSurface,
                }}
              >
                <Stack gap="md">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <Stack gap={4}>
                      <Group gap="xs">
                        <Text size="sm" fw={700}>
                          {key.name}
                        </Text>
                        <Badge color={key.environment === 'live' ? 'blue' : 'gray'} variant="light">
                          {key.environment}
                        </Badge>
                        <Badge color={lifecycle === 'expired' ? 'red' : 'teal'} variant="light">
                          {lifecycle}
                        </Badge>
                        {budgetBadge ? (
                          <Badge color={budgetBadge.color} variant="light">
                            {budgetBadge.label}
                          </Badge>
                        ) : null}
                      </Group>
                      <Group gap="xs" wrap="wrap">
                        <Text size="xs" c="dimmed">
                          Prefix
                        </Text>
                        <Code>{key.prefix}</Code>
                        <CopyButton value={key.prefix} timeout={1500}>
                          {({ copied, copy }) => (
                            <Button
                              size="xs"
                              variant="subtle"
                              onClick={copy}
                              leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                            >
                              {copied ? 'Copied' : 'Copy'}
                            </Button>
                          )}
                        </CopyButton>
                      </Group>
                    </Stack>

                    <Group gap="xs">
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconPencil size={14} />}
                        onClick={() => openBudgetEditor(key)}
                        disabled={isBusy}
                      >
                        Limit
                      </Button>
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconRefresh size={14} />}
                        onClick={() => void handleRotate(key.prefix)}
                        loading={isBusy}
                      >
                        Rotate
                      </Button>
                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        leftSection={<IconTrash size={14} />}
                        onClick={() => void handleRevoke(key.prefix)}
                        loading={isBusy}
                      >
                        Revoke
                      </Button>
                    </Group>
                  </Group>

                  <SimpleGrid cols={{ base: 2, md: 3 }} spacing="sm">
                    <Box>
                      <Text size="xs" c="dimmed">
                        Created
                      </Text>
                      <Text size="sm">{formatTimestamp(key.createdAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Last used
                      </Text>
                      <Text size="sm">{formatLastUsed(key.lastUsedAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Expires
                      </Text>
                      <Text size="sm">{formatTimestamp(key.expiresAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Scope count
                      </Text>
                      <Text size="sm">{key.scopes.length}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Credits spent
                      </Text>
                      <Text size="sm">{keyUsageSummary(key)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">
                        Builds
                      </Text>
                      <Text size="sm">
                        {(key.buildCount ?? 0).toLocaleString('en-US')}
                        {key.lastBuildAt ? ` · last ${new Date(key.lastBuildAt).toLocaleDateString()}` : ''}
                      </Text>
                    </Box>
                  </SimpleGrid>

                  <Group gap="xs" wrap="wrap">
                    {key.scopes.map((scope) => (
                      <Badge key={scope} variant="dot">
                        {scope}
                      </Badge>
                    ))}
                  </Group>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Connected apps"
        description="Apps you approved to use your account over OAuth, such as the Claude or ChatGPT Codebase connector. Each can read your projects and start builds that spend your credits, up to its spending limit."
      >
        <Stack gap="md">
          {!error && !loading && connectedApps.length === 0 ? (
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.6 }}>
              No connected apps. Add https://codebase.design/api/mcp as a connector in Claude or ChatGPT to connect one.
            </Text>
          ) : null}

          {connectedApps.map((app) => {
            const isBusy = busyPrefix === app.prefix;
            const budgetBadge = BUDGET_BADGE[keyBudgetState(app)];
            return (
              <Box
                key={app.prefix}
                style={{ border: `1px solid ${shellBorder}`, borderRadius: 14, padding: 16, backgroundColor: mutedSurface }}
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <Group gap="xs">
                      <Text size="sm" fw={700}>{app.name}</Text>
                      <Badge color="violet" variant="light">connected app</Badge>
                      {budgetBadge ? <Badge color={budgetBadge.color} variant="light">{budgetBadge.label}</Badge> : null}
                    </Group>
                    <Group gap="xs">
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconPencil size={14} />}
                        onClick={() => openBudgetEditor(app)}
                        disabled={isBusy}
                      >
                        Limit
                      </Button>
                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        leftSection={<IconTrash size={14} />}
                        onClick={() => void handleRevoke(app.prefix, app.name)}
                        loading={isBusy}
                      >
                        Disconnect
                      </Button>
                    </Group>
                  </Group>
                  <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
                    <Box>
                      <Text size="xs" c="dimmed">Connected</Text>
                      <Text size="sm">{formatTimestamp(app.createdAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Last used</Text>
                      <Text size="sm">{formatLastUsed(app.lastUsedAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Credits spent</Text>
                      <Text size="sm">{keyUsageSummary(app)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Builds</Text>
                      <Text size="sm">{(app.buildCount ?? 0).toLocaleString('en-US')}</Text>
                    </Box>
                  </SimpleGrid>
                  <Group gap="xs" wrap="wrap">
                    {app.scopes.map((scope) => <Badge key={scope} variant="dot">{scope}</Badge>)}
                  </Group>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </SettingsSection>
    </>
  );
}
