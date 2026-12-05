'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  MultiSelect,
  PasswordInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  useMantineColorScheme,
} from '@mantine/core';
import { IconAlertCircle, IconExternalLink, IconKey, IconRefresh, IconTrash } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';

type CredentialType = 'api_key' | 'oauth_token' | 'connection_string' | 'keypair';
type CredentialScope = 'user' | 'project';

type CredentialRecord = {
  _id?: string;
  integrationSlug: string;
  credentialType: CredentialType;
  label: string;
  scope: CredentialScope;
  projectIds: string[];
  expiresAt?: number | null;
  lastRotatedAt?: number | null;
  lastAccessedAt?: number | null;
  accessCount?: number;
  createdAt: number;
};

type ProjectRecord = {
  id: string;
  displayName?: string;
  name?: string;
};

const INTEGRATION_OPTIONS = [
  { value: 'vercel', label: 'Vercel' },
  { value: 'netlify', label: 'Netlify' },
  { value: 'digitalocean', label: 'DigitalOcean' },
  { value: 'github', label: 'GitHub' },
  { value: 'backblaze-b2', label: 'Backblaze B2' },
  { value: 'cloudflare', label: 'Cloudflare' },
  { value: 'custom', label: 'Custom integration' },
] as const;

const CREDENTIAL_TYPE_OPTIONS = [
  { value: 'api_key', label: 'API key' },
  { value: 'oauth_token', label: 'OAuth token' },
  { value: 'connection_string', label: 'Connection string' },
  { value: 'keypair', label: 'Keypair' },
] as const;

const EXPIRY_OPTIONS = [
  { value: 'never', label: 'Never expires' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '365 days' },
] as const;

const INTEGRATION_LABELS = Object.fromEntries(
  INTEGRATION_OPTIONS.map((option) => [option.value, option.label]),
) as Record<string, string>;

const CREDENTIAL_TYPE_LABELS = Object.fromEntries(
  CREDENTIAL_TYPE_OPTIONS.map((option) => [option.value, option.label]),
) as Record<CredentialType, string>;
const CREDENTIALS_DOCS_URL = '/docs/deploy-secrets';

function formatTimestamp(value?: number | null): string {
  if (!value) return 'Not recorded';
  return new Date(value).toLocaleString();
}

function formatExpiry(value?: number | null): string {
  if (!value) return 'Never';
  return new Date(value).toLocaleString();
}

function formatProjectLabel(project: ProjectRecord): string {
  const label = project.displayName || project.name || project.id;
  return label === project.id ? project.id : `${label} (${project.id})`;
}

function normalizeCustomSlug(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
}

function isValidCustomSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function integrationLabel(slug: string): string {
  return INTEGRATION_LABELS[slug] || slug;
}

export function CredentialsPanel({ isBypassSession }: { isBypassSession: boolean }) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);
  const shellBorder = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
  const mutedSurface = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)';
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

  const [credentials, setCredentials] = useState<CredentialRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [integration, setIntegration] = useState<string>('vercel');
  const [customIntegration, setCustomIntegration] = useState('');
  const [label, setLabel] = useState('');
  const [credentialType, setCredentialType] = useState<CredentialType>('api_key');
  const [scope, setScope] = useState<CredentialScope>('user');
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [expiry, setExpiry] = useState<string>('never');
  const [plaintext, setPlaintext] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);

  const effectiveIntegrationSlug = useMemo(() => {
    return integration === 'custom' ? normalizeCustomSlug(customIntegration) : integration;
  }, [integration, customIntegration]);

  const existingCredential = useMemo(() => {
    return credentials.find((credential) => credential.integrationSlug === effectiveIntegrationSlug) || null;
  }, [credentials, effectiveIntegrationSlug]);

  const projectOptions = useMemo(() => {
    return projects.map((project) => ({
      value: project.id,
      label: formatProjectLabel(project),
    }));
  }, [projects]);

  const projectLabels = useMemo(() => {
    return new Map(projects.map((project) => [project.id, formatProjectLabel(project)]));
  }, [projects]);

  const loadCredentials = useCallback(async () => {
    if (isBypassSession) {
      setCredentials([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await backendFetch(`${getBackendHttpBase()}/api/credentials`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
      }

      setCredentials(Array.isArray(data.credentials) ? data.credentials : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stored credentials');
    } finally {
      setLoading(false);
    }
  }, [isBypassSession]);

  const loadProjects = useCallback(async () => {
    if (isBypassSession) {
      setProjects([]);
      setSelectedProjectIds([]);
      setLoadingProjects(false);
      return;
    }

    setLoadingProjects(true);

    try {
      const response = await backendFetch(`${getBackendHttpBase()}/projects`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
      }

      const nextProjects = Array.isArray(data.projects) ? data.projects : [];
      setProjects(nextProjects);
      setSelectedProjectIds((current) => current.filter((projectId) => nextProjects.some((project: { id: string }) => project.id === projectId)));
    } catch (err) {
      notifications.show({
        color: 'yellow',
        title: 'Projects unavailable',
        message: err instanceof Error ? err.message : 'Unable to load projects for project-scoped credentials.',
      });
    } finally {
      setLoadingProjects(false);
    }
  }, [isBypassSession]);

  useEffect(() => {
    void loadCredentials();
    void loadProjects();
  }, [loadCredentials, loadProjects]);

  const handleStore = async () => {
    if (isBypassSession) {
      notifications.show({
        color: 'yellow',
        title: 'Preview mode',
        message: 'Credential vault writes require a signed-in account.',
      });
      return;
    }

    if (!effectiveIntegrationSlug) {
      notifications.show({
        color: 'red',
        title: 'Integration required',
        message: 'Choose a provider or enter a custom integration slug.',
      });
      return;
    }

    if (integration === 'custom' && !isValidCustomSlug(effectiveIntegrationSlug)) {
      notifications.show({
        color: 'red',
        title: 'Custom slug required',
        message: 'Use lowercase letters, numbers, and dashes for custom integrations.',
      });
      return;
    }

    if (!label.trim() || !plaintext.trim()) {
      notifications.show({
        color: 'red',
        title: 'Credential details required',
        message: 'Label and secret value are both required.',
      });
      return;
    }

    if (scope === 'project' && selectedProjectIds.length === 0) {
      notifications.show({
        color: 'red',
        title: 'Project selection required',
        message: 'Choose at least one project for project-scoped credentials.',
      });
      return;
    }

    setSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        integrationSlug: effectiveIntegrationSlug,
        credentialType,
        plaintext: plaintext.trim(),
        label: label.trim(),
        scope,
        projectIds: scope === 'project' ? selectedProjectIds : [],
      };

      if (expiry !== 'never') {
        payload.expiresAt = Date.now() + Number(expiry) * 24 * 60 * 60 * 1000;
      }

      const response = await backendFetch(`${getBackendHttpBase()}/api/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Store failed (${response.status})`);
      }

      notifications.show({
        color: 'green',
        title: existingCredential ? 'Credential replaced' : 'Credential stored',
        message: existingCredential
          ? `${integrationLabel(effectiveIntegrationSlug)} now points at the updated encrypted secret.`
          : `${integrationLabel(effectiveIntegrationSlug)} has been added to your encrypted credential vault.`,
      });

      setPlaintext('');
      if (!existingCredential) {
        setLabel('');
        setCredentialType('api_key');
        setScope('user');
        setSelectedProjectIds([]);
        setExpiry('never');
      }
      await loadCredentials();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Store failed',
        message: err instanceof Error ? err.message : 'Unable to store the encrypted credential.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (integrationSlug: string) => {
    if (!window.confirm(`Delete the stored ${integrationLabel(integrationSlug)} credential?`)) {
      return;
    }

    setDeletingSlug(integrationSlug);

    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/credentials/${encodeURIComponent(integrationSlug)}`,
        { method: 'DELETE' },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Delete failed (${response.status})`);
      }

      notifications.show({
        color: 'green',
        title: 'Credential deleted',
        message: `${integrationLabel(integrationSlug)} has been removed from the vault.`,
      });
      await loadCredentials();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Unable to delete the stored credential.',
      });
    } finally {
      setDeletingSlug(null);
    }
  };

  const sortedCredentials = useMemo(() => {
    return [...credentials].sort((left, right) => left.integrationSlug.localeCompare(right.integrationSlug));
  }, [credentials]);

  return (
    <>
      <SettingsSection
        title="Store provider credentials"
        description="Manage encrypted deploy and service secrets for Vercel, Netlify, DigitalOcean, GitHub, Backblaze B2, Cloudflare, and future integrations."
      >
        <Stack gap="lg">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Text size="xs" c={tokens.textMuted}>
              Review credential scope, encryption, and rotation guidance before storing secrets.
            </Text>
            <Button
              component="a"
              href={CREDENTIALS_DOCS_URL}
              target="_blank"
              rel="noreferrer"
              size="xs"
              variant="subtle"
              leftSection={<IconExternalLink size={14} />}
            >
              Credential docs
            </Button>
          </Group>

          {isBypassSession ? (
            <Alert color="yellow" title="Preview mode">
              Credential vault writes require a signed-in account. QA and development bypass sessions can inspect the screen but cannot persist secrets.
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
                Encrypted at rest
              </Text>
            </Group>
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.65 }}>
              Codebase stores only encrypted credential payloads in Convex. Saving another secret for the same integration slug replaces the existing vault entry instead of duplicating it.
            </Text>
          </Box>

          <SimpleGrid cols={{ base: 1, md: integration === 'custom' ? 3 : 2 }} spacing="md">
            <Select
              label="Integration"
              data={INTEGRATION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={integration}
              onChange={(value) => setIntegration(value || 'vercel')}
              allowDeselect={false}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
            {integration === 'custom' ? (
              <TextInput
                label="Custom slug"
                placeholder="internal-provider"
                value={customIntegration}
                onChange={(event) => setCustomIntegration(event.currentTarget.value)}
                disabled={isBypassSession || submitting}
                styles={inputStyles}
              />
            ) : null}
            <TextInput
              label="Label"
              placeholder="Production deploy token"
              value={label}
              onChange={(event) => setLabel(event.currentTarget.value)}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
            <Select
              label="Credential type"
              data={CREDENTIAL_TYPE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={credentialType}
              onChange={(value) => setCredentialType((value as CredentialType) || 'api_key')}
              allowDeselect={false}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
            <Box>
              <Text size="sm" fw={500} mb={6} c={isDark ? '#c8c8c8' : '#333'}>
                Scope
              </Text>
              <SegmentedControl
                fullWidth
                value={scope}
                onChange={(value) => setScope(value as CredentialScope)}
                disabled={isBypassSession || submitting}
                data={[
                  { value: 'user', label: 'User' },
                  { value: 'project', label: 'Project' },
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
              data={EXPIRY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={expiry}
              onChange={(value) => setExpiry(value || 'never')}
              allowDeselect={false}
              disabled={isBypassSession || submitting}
              styles={inputStyles}
            />
          </SimpleGrid>

          {scope === 'project' ? (
            <MultiSelect
              label="Projects"
              placeholder={loadingProjects ? 'Loading projects...' : 'Select one or more projects'}
              data={projectOptions}
              value={selectedProjectIds}
              onChange={setSelectedProjectIds}
              searchable
              disabled={isBypassSession || submitting || loadingProjects}
              styles={inputStyles}
            />
          ) : null}

          <PasswordInput
            label="Secret value"
            description="The raw secret is encrypted before it leaves the backend boundary."
            placeholder="Paste the provider secret"
            value={plaintext}
            onChange={(event) => setPlaintext(event.currentTarget.value)}
            disabled={isBypassSession || submitting}
            styles={inputStyles}
          />

          <Group justify="space-between" align="center" wrap="wrap">
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.6, maxWidth: 520 }}>
              Use a custom slug when the provider is not listed yet. Existing integration slugs can be replaced without exposing the previously stored plaintext.
            </Text>
            <Button onClick={handleStore} loading={submitting} disabled={isBypassSession}>
              {existingCredential ? 'Replace credential' : 'Store credential'}
            </Button>
          </Group>
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Stored credentials"
        description="Review encrypted deploy and service secrets by integration, scope, expiry, and access history before deleting them."
      >
        <Stack gap="md">
          <Group justify="space-between" align="center">
            <Text size="xs" c="dimmed">
              This list shows metadata only. Stored plaintext is never rendered here.
            </Text>
            <Button
              variant="light"
              leftSection={<IconRefresh size={16} />}
              onClick={() => void loadCredentials()}
              loading={loading}
            >
              Refresh
            </Button>
          </Group>

          {error ? (
            <Alert color="red" title="Unable to load credentials" icon={<IconAlertCircle size={16} />}>
              <Group justify="space-between" align="center" wrap="wrap">
                <Text size="sm">{error}</Text>
                <Button size="xs" variant="light" onClick={() => void loadCredentials()}>
                  Retry
                </Button>
              </Group>
            </Alert>
          ) : null}

          {!error && !loading && sortedCredentials.length === 0 ? (
            <Box
              style={{
                padding: '18px 16px',
                borderRadius: 12,
                border: `1px dashed ${shellBorder}`,
                backgroundColor: mutedSurface,
              }}
            >
              <Text size="sm" fw={600}>
                No credentials stored yet
              </Text>
              <Text size="xs" c="dimmed" mt={6} style={{ lineHeight: 1.6 }}>
                Add provider secrets above so deploy targets and future integrations can reuse them without copying plaintext into project files.
              </Text>
            </Box>
          ) : null}

          {sortedCredentials.map((credential) => {
            const isDeleting = deletingSlug === credential.integrationSlug;

            return (
              <Box
                key={credential.integrationSlug}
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
                      <Group gap="xs" wrap="wrap">
                        <Text size="sm" fw={700}>
                          {integrationLabel(credential.integrationSlug)}
                        </Text>
                        <Badge variant="light" color="blue">
                          {CREDENTIAL_TYPE_LABELS[credential.credentialType]}
                        </Badge>
                        <Badge variant="light" color={credential.scope === 'project' ? 'violet' : 'gray'}>
                          {credential.scope}
                        </Badge>
                      </Group>
                      <Group gap="xs" wrap="wrap">
                        <Text size="xs" c="dimmed">
                          Slug
                        </Text>
                        <Code>{credential.integrationSlug}</Code>
                      </Group>
                    </Stack>
                    <Button
                      color="red"
                      variant="light"
                      leftSection={<IconTrash size={16} />}
                      onClick={() => void handleDelete(credential.integrationSlug)}
                      loading={isDeleting}
                    >
                      Delete
                    </Button>
                  </Group>

                  <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
                    <Box>
                      <Text size="xs" c="dimmed">Label</Text>
                      <Text size="sm">{credential.label}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Expiry</Text>
                      <Text size="sm">{formatExpiry(credential.expiresAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Last rotated</Text>
                      <Text size="sm">{formatTimestamp(credential.lastRotatedAt)}</Text>
                    </Box>
                    <Box>
                      <Text size="xs" c="dimmed">Last accessed</Text>
                      <Text size="sm">{formatTimestamp(credential.lastAccessedAt)}</Text>
                    </Box>
                  </SimpleGrid>

                  <Group gap="xs" wrap="wrap">
                    <Badge variant="outline" color="gray">
                      Access count: {credential.accessCount ?? 0}
                    </Badge>
                    <Badge variant="outline" color="gray">
                      Created: {formatTimestamp(credential.createdAt)}
                    </Badge>
                  </Group>

                  {credential.scope === 'project' ? (
                    <Box>
                      <Text size="xs" c="dimmed" mb={6}>
                        Project scope
                      </Text>
                      <Group gap="xs" wrap="wrap">
                        {credential.projectIds.length > 0
                          ? credential.projectIds.map((projectId) => (
                            <Badge key={projectId} variant="light" color="violet">
                              {projectLabels.get(projectId) || projectId}
                            </Badge>
                          ))
                          : <Badge variant="light" color="yellow">No projects recorded</Badge>}
                      </Group>
                    </Box>
                  ) : null}
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </SettingsSection>
    </>
  );
}
