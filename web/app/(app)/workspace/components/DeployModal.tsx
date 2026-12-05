'use client';

/**
 * DeployModal — three-phase UX for Q-8 one-click deploy.
 *
 *   connect   — user has not yet authorized the provider; button links
 *               to /api/oauth/:provider/start which 302s to the provider.
 *   configure — user confirms the project name and clicks Deploy.
 *   progress  — polling the backend for deploy status, surfaces the
 *               live URL on success. A Codebase publish answers 202
 *               `building` at once and builds in the background, so this
 *               phase covers the whole build and upload.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Stack, Text, Button, TextInput, Group, Loader, Anchor, Alert, CopyButton, Divider, Badge } from '@mantine/core';
import { IconRocket, IconExternalLink, IconCircleCheck, IconAlertTriangle, IconCopy } from '@tabler/icons-react';
import { getBackendHttpBase } from '../utils';
import { getBackendAuthToken } from '@/lib/backendAuth';
import { useOptionalWorkspace } from '../contexts/WorkspaceContext';
import { DeployHistory } from './DeployHistory';
import { BaseLaunchChecklist } from './BaseLaunchChecklist';
import type { BaseListing } from '@/lib/baseLaunch';

type Provider = 'vercel' | 'netlify' | 'codebase';
type Phase = 'configure' | 'progress' | 'ready' | 'error';

export interface DeployModalProps {
  provider: Provider;
  userId: string;
  projectId: string;
  connected: boolean;
  baseApp?: boolean;
  onClose: () => void;
}

const PROVIDER_LABEL: Record<Provider, string> = {
  codebase: 'Codebase',
  vercel: 'Vercel',
  netlify: 'Netlify',
};

/** Consecutive failed status polls tolerated before giving up (a deploy restart, a flaky edge). */
const MAX_POLL_FAILURES = 3;

interface DeployFailureBody {
  buildError?: unknown;
  checklist?: { checks?: Array<{ name?: string; detail?: string; status?: string }> };
}

/** The extra lines under a failed deploy: the build log tail and the failed launch checks. */
export function deployFailureDetails(body: DeployFailureBody): string[] {
  const failedChecks = Array.isArray(body.checklist?.checks)
    ? body.checklist.checks
      .filter((check) => check.status === 'fail')
      .map((check) => `${check.name || 'Launch check'}: ${check.detail || 'Failed'}`)
    : [];
  return [...(body.buildError ? [String(body.buildError)] : []), ...failedChecks];
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

export function DeployModal({ provider, userId, projectId, connected, baseApp = false, onClose }: DeployModalProps) {
  const [name, setName] = useState(projectId);
  const [deployId, setDeployId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>(connected ? 'configure' : 'configure');
  const [url, setUrl] = useState<string | null>(null);
  const [listing, setListing] = useState<BaseListing | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string[]>([]);
  const [reconnect, setReconnect] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const backend = useMemo(() => getBackendHttpBase(), []);
  const workspace = useOptionalWorkspace();
  const requiresConnection = provider !== 'codebase' && !connected;

  const startOAuth = useCallback(() => {
    if (provider === 'codebase') return;
    const returnTo = encodeURIComponent(window.location.pathname);
    window.location.href = `${backend}/api/oauth/${provider}/start?userId=${encodeURIComponent(userId)}&returnTo=${returnTo}`;
  }, [backend, provider, userId]);

  const kick = useCallback(async () => {
    setErrorMessage(null);
    setErrorDetails([]);
    setReconnect(false);
    setPhase('progress');
    try {
      // Same auth the rest of the workspace uses: the session cookie, plus a
      // Bearer token when one is available. Without either, every deploy
      // returned 401 and the modal showed "Deploy failed" forever.
      const token = await getBackendAuthToken();
      const res = await fetch(`${backend}/api/deploy/${provider}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ userId, projectId, name }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 && body.errorType === 'auth_required') {
          workspace?.setAuthModalReason('deploy-requires-auth');
          workspace?.setShowAuthModal(true);
          onClose();
          return;
        }
        setErrorMessage(body.error || `Deploy failed (${res.status})`);
        setErrorDetails(deployFailureDetails(body));
        setReconnect(Boolean(body.reconnect));
        setPhase('error');
        return;
      }
      setDeployId(body.deployId);
      if (body.url) setUrl(body.url);
      // A Base publish returns the Base.dev listing fields it generated.
      setListing(body.listing && typeof body.listing === 'object' ? (body.listing as BaseListing) : null);
      if (body.status === 'ready') setPhase('ready');
    } catch (e: unknown) {
      setErrorMessage(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [backend, provider, userId, projectId, name, workspace, onClose]);

  // Elapsed time while a deploy is in progress.
  useEffect(() => {
    if (phase !== 'progress') return;
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  // Poll the deploy status until terminal.
  useEffect(() => {
    if (phase !== 'progress' || !deployId) return;
    let cancelled = false;
    let attempt = 0;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const fail = (message: string, body: DeployFailureBody & { reconnect?: boolean } = {}) => {
      setErrorMessage(message);
      setErrorDetails(deployFailureDetails(body));
      setReconnect(Boolean(body.reconnect));
      setPhase('error');
    };

    const tick = async () => {
      if (cancelled) return;
      try {
        const token = await getBackendAuthToken();
        const res = await fetch(
          `${backend}/api/deploy/${provider}/${encodeURIComponent(deployId)}`,
          { credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} },
        );
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          // A 5xx or rate limit is retried a few times; anything else is final.
          const transient = res.status >= 500 || res.status === 429;
          if (!transient || ++failures >= MAX_POLL_FAILURES) {
            fail(body.error || `Status poll failed (${res.status})`, body);
            return;
          }
        } else {
          failures = 0;
          if (body.url) setUrl(body.url);
          if (body.status === 'ready') {
            // A Base publish hands back the Base.dev listing fields it generated.
            setListing(body.listing && typeof body.listing === 'object' ? (body.listing as BaseListing) : null);
            setPhase('ready');
            return;
          }
          if (body.status === 'error') {
            fail(body.message || body.error || 'Provider reported an error', body);
            return;
          }
        }
      } catch (e: unknown) {
        if (cancelled) return;
        if (++failures >= MAX_POLL_FAILURES) {
          fail(e instanceof Error ? e.message : String(e));
          return;
        }
      }
      attempt += 1;
      // Exponential-ish backoff: 2s, 3s, 5s, 5s, 5s...
      const delay = attempt < 3 ? 2000 + attempt * 1000 : 5000;
      if (!cancelled) timer = setTimeout(tick, delay);
    };

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, deployId, backend, provider, userId]);

  return (
    <Modal
      opened
      onClose={onClose}
      title={baseApp ? 'Publish Base app' : `Deploy to ${PROVIDER_LABEL[provider]}`}
      centered
      radius="lg"
      size={phase === 'ready' && baseApp ? 'lg' : 'md'}
      styles={{
        content: {
          backgroundColor: 'rgba(10, 10, 18, 0.92)',
          backdropFilter: 'blur(24px) saturate(1.4)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.4)',
          border: '1px solid rgba(255,255,255,0.08)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.5)',
        },
        header: {
          backgroundColor: 'transparent',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        },
        title: { fontWeight: 700, fontSize: 16 },
        overlay: {
          backgroundColor: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(4px)',
        },
      }}
    >
      {requiresConnection && phase === 'configure' && (
        <Stack gap="md">
          <Text size="sm">
            Connect your {PROVIDER_LABEL[provider]} account to deploy this build.
          </Text>
          <Button leftSection={<IconExternalLink size={14} />} onClick={startOAuth} data-testid="oauth-start">
            Connect {PROVIDER_LABEL[provider]}
          </Button>
        </Stack>
      )}

      {!requiresConnection && phase === 'configure' && (
        <Stack gap="md">
          {baseApp && (
            <Group justify="space-between" align="center" wrap="nowrap">
              <Text size="sm" c="dimmed">
                Preview stays on testnet. Publish creates a fresh mainnet build.
              </Text>
              <Badge color="blue" variant="light" style={{ flexShrink: 0 }}>Base Mainnet</Badge>
            </Group>
          )}
          <TextInput
            label="Project name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            required
            data-testid="deploy-name"
          />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={onClose}>Cancel</Button>
            <Button leftSection={<IconRocket size={14} />} onClick={kick} data-testid="deploy-submit">
              {baseApp ? 'Publish' : 'Deploy'}
            </Button>
          </Group>
          <Divider label="Recent deployments" labelPosition="left" my={4} />
          <DeployHistory projectId={projectId} filterProvider={provider} limit={5} />
        </Stack>
      )}

      {phase === 'progress' && (
        <Stack align="center" gap="sm" py="md" data-testid="deploy-progress">
          <Loader />
          <Text size="sm">
            {baseApp ? 'Building and publishing for Base Mainnet...' : `Deploying to ${PROVIDER_LABEL[provider]}...`}
          </Text>
          <Text size="xs" c="dimmed" data-testid="deploy-elapsed">
            {provider === 'codebase'
              ? `${deployId ? 'Building a fresh production build and uploading it' : 'Starting'} · ${formatElapsed(elapsed)}`
              : formatElapsed(elapsed)}
          </Text>
          {provider === 'codebase' && (
            <Text size="xs" c="dimmed" ta="center">
              This usually takes one to three minutes. The result appears here when it finishes.
            </Text>
          )}
        </Stack>
      )}

      {phase === 'ready' && url && baseApp && provider === 'codebase' && (
        <Stack gap="md">
          <Alert icon={<IconCircleCheck size={16} />} color="teal" title="Base app is live" data-testid="deploy-ready">
            Published to its stable URL on Base mainnet. The steps below make it discoverable.
          </Alert>
          <BaseLaunchChecklist projectId={projectId} url={url} listing={listing} />
        </Stack>
      )}

      {phase === 'ready' && url && !(baseApp && provider === 'codebase') && (
        <Stack gap="md">
          <Alert icon={<IconCircleCheck size={16} />} color="teal" title={baseApp ? 'Base app is live' : 'Deployment ready'} data-testid="deploy-ready">
            {baseApp ? 'Your stable primary URL is ready for Base.dev.' : `Your project is live on ${PROVIDER_LABEL[provider]}.`}
          </Alert>
          <Group>
            <Anchor href={url} target="_blank" rel="noreferrer" data-testid="deploy-visit">
              <Button leftSection={<IconExternalLink size={14} />}>Visit</Button>
            </Anchor>
            <CopyButton value={url}>
              {({ copied, copy }) => (
                <Button variant="light" leftSection={<IconCopy size={14} />} onClick={copy}>
                  {copied ? 'Copied' : 'Copy URL'}
                </Button>
              )}
            </CopyButton>
          </Group>
          {baseApp && (
            <Anchor href="https://base.dev" target="_blank" rel="noreferrer">
              <Button fullWidth leftSection={<IconExternalLink size={14} />}>
                Continue on Base.dev
              </Button>
            </Anchor>
          )}
        </Stack>
      )}

      {phase === 'error' && (
        <Stack gap="md">
          <Alert icon={<IconAlertTriangle size={16} />} color="red" title="Deploy failed">
            {errorMessage}
          </Alert>
          {errorDetails.length > 0 && (
            <Stack gap={6}>
              {errorDetails.map((detail) => (
                <Text key={detail} size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                  {detail}
                </Text>
              ))}
            </Stack>
          )}
          {reconnect ? (
            <Button onClick={startOAuth}>Reconnect {PROVIDER_LABEL[provider]}</Button>
          ) : (
            <Group justify="flex-end">
              <Button variant="subtle" onClick={onClose}>Close</Button>
              <Button onClick={() => { setPhase('configure'); setErrorMessage(null); setErrorDetails([]); }}>
                Try again
              </Button>
            </Group>
          )}
        </Stack>
      )}
    </Modal>
  );
}
