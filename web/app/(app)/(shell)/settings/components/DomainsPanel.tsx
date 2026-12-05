'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconExternalLink,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconWorld,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';

type DomainRecord = {
  projectId: string;
  userId: string;
  hostname: string;
  type: 'auto' | 'slug' | 'cname';
  deployTarget: 'codebase' | 'vercel' | 'netlify';
  deployTargetUrl?: string;
  cloudflareDnsRecordId?: string;
  cnameTarget?: string;
  cnameStatus?: 'pending' | 'verified' | 'failed';
  verifiedAt?: number;
  tlsStatus?: 'pending' | 'provisioned' | 'expired' | 'failed';
  createdAt: number;
  updatedAt: number;
};

type LiveCheck = {
  checkedAt: number;
  verified: boolean;
  actual: string | null;
  error?: string;
};

type ProjectRecord = {
  id: string;
  displayName?: string;
  name?: string;
};

type CreateMode = 'slug' | 'cname';

type CreateResult = {
  color: string;
  title: string;
  message: string;
};

const DOCS_URL = '/docs/deploy-secrets';

function formatTimestamp(value?: number): string {
  if (!value) return 'Not recorded';
  return new Date(value).toLocaleString();
}

function formatDomainType(type: DomainRecord['type']): string {
  if (type === 'auto') return 'Auto subdomain';
  if (type === 'slug') return 'Vanity slug';
  return 'Custom CNAME';
}

function formatProjectLabel(project: ProjectRecord): string {
  const label = project.displayName || project.name || project.id;
  return label === project.id ? project.id : `${label} (${project.id})`;
}

function isValidHostname(value: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(value);
}

function getVerificationBadge(domain: DomainRecord): { label: string; color: string } {
  if (domain.type !== 'cname') {
    return { label: 'Codebase-managed', color: 'blue' };
  }

  if (domain.cnameStatus === 'verified') {
    return { label: 'Verified', color: 'green' };
  }

  if (domain.cnameStatus === 'failed') {
    return { label: 'Failed', color: 'red' };
  }

  return { label: 'Pending', color: 'yellow' };
}

function getTlsBadge(domain: DomainRecord): { label: string; color: string } {
  if (domain.tlsStatus === 'provisioned') {
    return { label: 'Provisioned', color: 'green' };
  }

  if (domain.tlsStatus === 'pending') {
    return { label: 'Pending', color: 'yellow' };
  }

  if (domain.tlsStatus === 'expired') {
    return { label: 'Expired', color: 'orange' };
  }

  if (domain.tlsStatus === 'failed') {
    return { label: 'Failed', color: 'red' };
  }

  return domain.type === 'cname'
    ? { label: 'Not reported', color: 'gray' }
    : { label: 'Codebase-managed', color: 'blue' };
}

function getDnsSummary(domain: DomainRecord): { label: string; value: string } {
  if (domain.type === 'cname') {
    return {
      label: 'Expected DNS record',
      value: domain.cnameTarget
      ? `${domain.hostname} CNAME ${domain.cnameTarget} or approved A/AAAA edge record`
        : `${domain.hostname} DNS target unavailable`,
    };
  }

  return {
    label: 'Expected DNS record',
    value: `${domain.hostname} is provisioned by Codebase DNS`,
  };
}

function getTroubleshootingCopy(domain: DomainRecord, liveCheck?: LiveCheck): string {
  if (domain.type !== 'cname') {
    return 'Codebase-managed subdomains do not require an external DNS step. Use the hosting docs if the route or certificate state looks stale.';
  }

  if (liveCheck) {
    if (liveCheck.verified) {
      return 'Live DNS matches the expected Codebase target. If TLS is still pending, wait for the next status sync or consult the hosting docs.';
    }

    if (liveCheck.actual) {
      return `Live DNS currently resolves to ${liveCheck.actual}. Update your DNS provider so ${domain.hostname} points to ${domain.cnameTarget ?? 'the Codebase target'} or an approved A/AAAA edge record.`;
    }

    return `No matching Codebase target is visible yet. Add the DNS record for ${domain.hostname} and point it to ${domain.cnameTarget ?? 'the Codebase target'} or an approved A/AAAA edge record, then re-run the live check.`;
  }

  if (domain.cnameStatus === 'verified') {
    return 'The stored status says DNS verification succeeded. Re-run the live check if you changed DNS after the last sync.';
  }

  if (domain.cnameStatus === 'failed') {
    return `The last stored verification failed. Make sure ${domain.hostname} points to ${domain.cnameTarget ?? 'the Codebase CNAME target'} before retrying.`;
  }

  return `Waiting for DNS propagation. Add a CNAME record from ${domain.hostname} to ${domain.cnameTarget ?? 'the Codebase CNAME target'}, then run a live check.`;
}

export function DomainsPanel({ isBypassSession }: { isBypassSession: boolean }) {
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

  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveChecks, setLiveChecks] = useState<Record<string, LiveCheck>>({});
  const [checkingHost, setCheckingHost] = useState<string | null>(null);
  const [deletingHost, setDeletingHost] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [createMode, setCreateMode] = useState<CreateMode>('slug');
  const [slug, setSlug] = useState('');
  const [hostname, setHostname] = useState('');
  const [submittingCreate, setSubmittingCreate] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createResult, setCreateResult] = useState<CreateResult | null>(null);

  const summary = useMemo(() => {
    return {
      total: domains.length,
      managed: domains.filter((domain) => domain.type !== 'cname').length,
      verified: domains.filter((domain) => domain.cnameStatus === 'verified').length,
      pending: domains.filter((domain) => domain.cnameStatus === 'pending').length,
      failed: domains.filter((domain) => domain.cnameStatus === 'failed').length,
    };
  }, [domains]);

  const projectOptions = useMemo(() => {
    return projects.map((project) => ({
      value: project.id,
      label: formatProjectLabel(project),
    }));
  }, [projects]);

  const loadDomains = useCallback(async () => {
    if (isBypassSession) {
      setDomains([]);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await backendFetch(`${getBackendHttpBase()}/api/domains`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
      }

      setDomains(Array.isArray(data.domains) ? data.domains : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load domains');
    } finally {
      setLoading(false);
    }
  }, [isBypassSession]);

  const loadProjects = useCallback(async () => {
    if (isBypassSession) {
      setProjects([]);
      setSelectedProjectId('');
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
      setSelectedProjectId((current) => {
        if (current && nextProjects.some((project: { id: string }) => project.id === current)) {
          return current;
        }
        return nextProjects[0]?.id || '';
      });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoadingProjects(false);
    }
  }, [isBypassSession]);

  useEffect(() => {
    void loadDomains();
  }, [isBypassSession, loadDomains]);

  useEffect(() => {
    void loadProjects();
  }, [isBypassSession, loadProjects]);

  const runLiveCheck = async (hostname: string) => {
    setCheckingHost(hostname);
    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/domains/verify/${encodeURIComponent(hostname)}`,
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Live check failed (${response.status})`);
      }

      setLiveChecks((current) => ({
        ...current,
        [hostname]: {
          checkedAt: Date.now(),
          verified: !!data.verified,
          actual: typeof data.actual === 'string' ? data.actual : null,
          error: typeof data.error === 'string' ? data.error : undefined,
        },
      }));

      notifications.show({
        color: data.verified ? 'green' : 'yellow',
        title: data.verified ? 'DNS verified' : 'DNS still pending',
        message: data.verified
          ? `${hostname} resolves to the expected CNAME target.`
          : `Latest DNS probe did not find the expected CNAME for ${hostname}.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Live DNS check failed',
        message: err instanceof Error ? err.message : 'Unable to verify the domain right now.',
      });
    } finally {
      setCheckingHost(null);
    }
  };

  const handleCreate = async () => {
    if (isBypassSession) {
      notifications.show({
        color: 'yellow',
        title: 'Preview mode',
        message: 'Domain registration requires a signed-in account.',
      });
      return;
    }

    if (!selectedProjectId) {
      const message = 'Choose a project before registering a domain.';
      setCreateError(message);
      notifications.show({
        color: 'red',
        title: 'Project required',
        message,
      });
      return;
    }

    const normalizedSlug = slug.trim().toLowerCase();
    const normalizedHostname = hostname.trim().toLowerCase();
    if (createMode === 'slug' && !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(normalizedSlug)) {
      const message = 'Slug must be 1-63 lowercase letters, numbers, or hyphens.';
      setCreateError(message);
      notifications.show({
        color: 'red',
        title: 'Invalid slug',
        message,
      });
      return;
    }
    if (createMode === 'cname' && !isValidHostname(normalizedHostname)) {
      const message = 'Enter a valid hostname such as app.example.com.';
      setCreateError(message);
      notifications.show({
        color: 'red',
        title: 'Invalid hostname',
        message,
      });
      return;
    }

    setSubmittingCreate(true);
    setCreateError(null);
    setCreateResult(null);

    try {
      const endpoint = createMode === 'slug' ? '/api/domains/slug' : '/api/domains/cname';
      const body = createMode === 'slug'
        ? { projectId: selectedProjectId, slug: normalizedSlug }
        : { projectId: selectedProjectId, hostname: normalizedHostname };
      const response = await backendFetch(`${getBackendHttpBase()}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Create failed (${response.status})`);
      }

      const result = createMode === 'slug'
        ? {
            color: 'green',
            title: 'Vanity slug reserved',
            message: typeof data.url === 'string'
              ? `${data.url} is now reserved for project ${selectedProjectId}.`
              : 'The Codebase-managed vanity slug has been reserved.',
          }
        : {
            color: 'blue',
            title: 'Custom domain registered',
            message: typeof data.instructions === 'string'
              ? data.instructions
              : `${normalizedHostname} is now tracked in the domain registry.`,
          };

      setCreateResult(result);
      if (createMode === 'slug') {
        setSlug('');
      } else {
        setHostname('');
      }
      notifications.show({
        color: result.color,
        title: result.title,
        message: result.message,
      });
      await loadDomains();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to register the domain right now.';
      setCreateError(message);
      notifications.show({
        color: 'red',
        title: 'Registration failed',
        message,
      });
    } finally {
      setSubmittingCreate(false);
    }
  };

  const handleDelete = async (domain: DomainRecord) => {
    const confirmMessage = domain.type === 'auto'
      ? `Delete ${domain.hostname}? Codebase will recreate the managed hostname on the next publish if the project still needs it.`
      : `Delete ${domain.hostname}? This removes the current domain binding.`;
    if (!window.confirm(confirmMessage)) {
      return;
    }

    setDeletingHost(domain.hostname);
    try {
      const response = await backendFetch(
        `${getBackendHttpBase()}/api/domains/${encodeURIComponent(domain.hostname)}`,
        { method: 'DELETE' },
      );
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : `Delete failed (${response.status})`);
      }

      setLiveChecks((current) => {
        const next = { ...current };
        delete next[domain.hostname];
        return next;
      });
      notifications.show({
        color: 'green',
        title: 'Domain removed',
        message: `${domain.hostname} has been removed from the domain registry.`,
      });
      await loadDomains();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Unable to delete the domain right now.',
      });
    } finally {
      setDeletingHost(null);
    }
  };

  return (
    <>
      <SettingsSection
        title="Register a domain"
        description="Claim a Codebase-managed vanity slug or register a custom CNAME against one of your projects."
      >
        <Stack gap="lg">
          {isBypassSession ? (
            <Alert color="yellow" title="Preview mode">
              Domain registration is only available for signed-in accounts because each request is scoped to an owned project.
            </Alert>
          ) : null}

          {createError ? (
            <Alert color="red" title="Unable to register domain">
              {createError}
            </Alert>
          ) : null}

          {createResult ? (
            <Alert color={createResult.color} title={createResult.title}>
              {createResult.message}
            </Alert>
          ) : null}

          {loadingProjects && !isBypassSession ? (
            <Box
              style={{
                padding: '18px',
                borderRadius: 12,
                border: `1px solid ${shellBorder}`,
                backgroundColor: mutedSurface,
              }}
            >
              <Text size="sm" c="dimmed">
                Loading project list...
              </Text>
            </Box>
          ) : null}

          {!loadingProjects && !isBypassSession && projects.length === 0 ? (
            <Alert color="yellow" title="No projects available">
              Create or publish a project first. The domain routes require a project you own before a vanity slug or custom hostname can be registered.
            </Alert>
          ) : null}

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Select
              label="Project"
              placeholder={loadingProjects ? 'Loading projects...' : 'Choose a project'}
              data={projectOptions}
              value={selectedProjectId || null}
              onChange={(value) => setSelectedProjectId(value || '')}
              disabled={isBypassSession || loadingProjects || projects.length === 0}
              styles={inputStyles}
            />

            <Box>
              <Text size="sm" fw={500} mb={6}>
                Domain type
              </Text>
              <SegmentedControl
                fullWidth
                value={createMode}
                onChange={(value) => setCreateMode(value as CreateMode)}
                data={[
                  { value: 'slug', label: 'Vanity slug' },
                  { value: 'cname', label: 'Custom CNAME' },
                ]}
                disabled={isBypassSession || projects.length === 0}
              />
            </Box>
          </SimpleGrid>

          {createMode === 'slug' ? (
            <TextInput
              label="Slug"
              placeholder="my-launch-site"
              description="Claims a Codebase-managed subdomain for the selected project."
              value={slug}
              onChange={(event) => setSlug(event.currentTarget.value.toLowerCase())}
              disabled={isBypassSession || projects.length === 0}
              styles={inputStyles}
            />
          ) : (
            <TextInput
              label="Hostname"
              placeholder="app.example.com"
              description="Registers a custom domain and returns the CNAME target you need to publish with your DNS provider."
              value={hostname}
              onChange={(event) => setHostname(event.currentTarget.value.toLowerCase())}
              disabled={isBypassSession || projects.length === 0}
              styles={inputStyles}
            />
          )}

          <Group justify="space-between" wrap="wrap">
            <Text size="xs" c="dimmed" style={{ maxWidth: 640, lineHeight: 1.7 }}>
              {createMode === 'slug'
                ? 'Vanity slugs create a Codebase-managed hostname and show up in the tracked domain inventory immediately after reservation.'
                : 'Custom domains stay pending until the expected CNAME is visible and TLS finishes provisioning.'}
            </Text>

            <Button
              leftSection={<IconPlus size={14} />}
              loading={submittingCreate}
              disabled={isBypassSession || projects.length === 0}
              onClick={() => void handleCreate()}
            >
              {createMode === 'slug' ? 'Reserve slug' : 'Register domain'}
            </Button>
          </Group>
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Domain inventory"
        description="Inspect the domain state already tracked by Codebase: expected DNS, recorded verification, TLS state, and the most recent sync timestamp."
      >
        <Stack gap="lg">
          {isBypassSession ? (
            <Alert color="yellow" title="Preview mode">
              Domain status is only available for signed-in accounts because the underlying registry is keyed to the authenticated user identity.
            </Alert>
          ) : null}

          <SimpleGrid cols={{ base: 1, md: 4 }} spacing="md">
            {[
              { label: 'Tracked domains', value: summary.total, color: tokens.accent },
              { label: 'Codebase-managed', value: summary.managed, color: '#2563eb' },
              { label: 'DNS verified', value: summary.verified, color: '#16a34a' },
              { label: 'Needs attention', value: summary.pending + summary.failed, color: '#d97706' },
            ].map((item) => (
              <Box
                key={item.label}
                style={{
                  padding: '14px',
                  borderRadius: 12,
                  border: `1px solid ${shellBorder}`,
                  backgroundColor: mutedSurface,
                }}
              >
                <Text size="xs" c="dimmed" tt="uppercase" style={{ letterSpacing: '0.08em' }}>
                  {item.label}
                </Text>
                <Text size="xl" fw={800} style={{ color: item.color, marginTop: 6 }}>
                  {item.value}
                </Text>
              </Box>
            ))}
          </SimpleGrid>

          {error ? (
            <Alert color="red" title="Unable to load domains">
              {error}
            </Alert>
          ) : null}

          {loading && !isBypassSession ? (
            <Box
              style={{
                padding: '18px',
                borderRadius: 12,
                border: `1px solid ${shellBorder}`,
                backgroundColor: mutedSurface,
              }}
            >
              <Text size="sm" c="dimmed">
                Loading domain status...
              </Text>
            </Box>
          ) : null}

          {!loading && domains.length === 0 ? (
            <Box
              style={{
                padding: '18px',
                borderRadius: 12,
                border: `1px dashed ${shellBorder}`,
                backgroundColor: mutedSurface,
              }}
            >
              <Stack gap="xs">
                <Group gap="xs">
                  <IconWorld size={16} color={tokens.accent} />
                  <Text size="sm" fw={600}>
                    No domains tracked yet
                  </Text>
                </Group>
                <Text size="sm" c="dimmed" style={{ lineHeight: 1.65 }}>
                  Use the register section above to claim a vanity slug or add a custom hostname. Once accepted, Codebase tracks auto subdomains, vanity slugs, and custom CNAME entries here in the domain registry.
                </Text>
              </Stack>
            </Box>
          ) : null}

          {domains.map((domain) => {
            const verificationBadge = getVerificationBadge(domain);
            const tlsBadge = getTlsBadge(domain);
            const dnsSummary = getDnsSummary(domain);
            const liveCheck = liveChecks[domain.hostname];

            return (
              <Box
                key={domain.hostname}
                style={{
                  padding: '16px',
                  borderRadius: 14,
                  border: `1px solid ${shellBorder}`,
                  backgroundColor: mutedSurface,
                }}
              >
                <Stack gap="md">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <Stack gap={4}>
                      <Group gap="xs" wrap="wrap">
                        <Text size="sm" fw={700}>
                          {domain.hostname}
                        </Text>
                        <Badge variant="light" color="gray">
                          {formatDomainType(domain.type)}
                        </Badge>
                        <Badge variant="light" color="blue">
                          {domain.deployTarget}
                        </Badge>
                      </Group>
                      <Text size="xs" c="dimmed">
                        Project <Code>{domain.projectId}</Code>
                      </Text>
                    </Stack>

                    <Group gap="xs" wrap="wrap">
                      <Badge variant="light" color={verificationBadge.color}>
                        Verification: {verificationBadge.label}
                      </Badge>
                      <Badge variant="light" color={tlsBadge.color}>
                        TLS: {tlsBadge.label}
                      </Badge>
                    </Group>
                  </Group>

                  <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
                    <Stack gap={6}>
                      <Text size="xs" c="dimmed">
                        {dnsSummary.label}
                      </Text>
                      <Code block>{dnsSummary.value}</Code>
                    </Stack>

                    <Stack gap={6}>
                      <Text size="xs" c="dimmed">
                        Last status sync
                      </Text>
                      <Text size="sm">{formatTimestamp(domain.updatedAt)}</Text>
                      <Text size="xs" c="dimmed">
                        Verified at: {formatTimestamp(domain.verifiedAt)}
                      </Text>
                    </Stack>
                  </SimpleGrid>

                  {liveCheck ? (
                    <Box
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: `1px solid ${shellBorder}`,
                        backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : '#fff',
                      }}
                    >
                      <Stack gap={4}>
                        <Text size="xs" c="dimmed">
                          Latest live DNS probe
                        </Text>
                        <Text size="sm">
                          {liveCheck.verified
                            ? `Matches expected target${liveCheck.actual ? ` (${liveCheck.actual})` : ''}.`
                            : liveCheck.actual
                              ? `Currently resolves to ${liveCheck.actual}.`
                              : 'Expected CNAME target not visible yet.'}
                        </Text>
                        <Text size="xs" c="dimmed">
                          Checked at {formatTimestamp(liveCheck.checkedAt)}
                          {liveCheck.error ? ` • Resolver note: ${liveCheck.error}` : ''}
                        </Text>
                      </Stack>
                    </Box>
                  ) : null}

                  <Box
                    style={{
                      padding: '12px 14px',
                      borderRadius: 10,
                      border: `1px solid ${shellBorder}`,
                      backgroundColor: isDark ? 'rgba(255,255,255,0.025)' : '#fff',
                    }}
                  >
                    <Group gap="xs" mb={6}>
                      <IconAlertCircle size={15} color={domain.cnameStatus === 'failed' ? '#dc2626' : tokens.accent} />
                      <Text size="sm" fw={600}>
                        Troubleshooting
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed" style={{ lineHeight: 1.7 }}>
                      {getTroubleshootingCopy(domain, liveCheck)}
                    </Text>
                  </Box>

                  <Group justify="space-between" wrap="wrap">
                    <Text size="xs" c="dimmed">
                      {domain.deployTargetUrl ? `Deploy target URL: ${domain.deployTargetUrl}` : 'Deploy target URL not recorded for this domain.'}
                    </Text>

                    <Group gap="xs" wrap="wrap">
                      {domain.type === 'cname' ? (
                        <Button
                          size="xs"
                          variant="light"
                          leftSection={<IconRefresh size={14} />}
                          loading={checkingHost === domain.hostname}
                          onClick={() => void runLiveCheck(domain.hostname)}
                        >
                          Check DNS now
                        </Button>
                      ) : (
                        <Group gap={6}>
                          <IconCheck size={14} color={tokens.accent} />
                          <Text size="xs" c="dimmed">
                            Managed by Codebase DNS
                          </Text>
                        </Group>
                      )}

                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        leftSection={<IconTrash size={14} />}
                        loading={deletingHost === domain.hostname}
                        onClick={() => void handleDelete(domain)}
                      >
                        Delete domain
                      </Button>
                    </Group>
                  </Group>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Docs & support"
        description="Use the shared documentation entry point when DNS or certificate state needs more context than the in-app status surface can provide."
      >
        <Stack gap="md">
          <Box
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              border: `1px solid ${shellBorder}`,
              backgroundColor: mutedSurface,
            }}
          >
            <Text size="sm" fw={600} mb={6}>
              What this page is showing
            </Text>
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.7 }}>
              The domain registry stores hostname ownership, the expected CNAME target for custom domains, recorded verification status, TLS state, and the most recent status update. Registration uses authenticated project selection, the live DNS button probes the current resolver state without changing the stored record, and delete removes a stale binding without bypassing the backend ownership checks.
            </Text>
          </Box>

          <Group wrap="wrap">
            <Button
              component="a"
              href={DOCS_URL}
              target="_blank"
              rel="noreferrer"
              leftSection={<IconExternalLink size={16} />}
            >
              Open documentation
            </Button>
            <Text size="xs" c="dimmed">
              Start at the shared documentation home, then jump into the latest hosting and custom-domain guidance from there.
            </Text>
          </Group>
        </Stack>
      </SettingsSection>
    </>
  );
}
