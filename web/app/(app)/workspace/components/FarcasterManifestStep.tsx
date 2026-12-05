'use client';

/**
 * FarcasterManifestStep — shown in the Publish modal after a Base app is
 * live. Codebase already serves the app's manifest at
 * /.well-known/farcaster.json; the one part it cannot produce is the
 * accountAssociation, which the owner signs with their own Farcaster account
 * in Farcaster's manifest tool. They paste the result here, the backend
 * checks it is signed for this exact domain, stores it and rewrites the live
 * manifest without rebuilding the site.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Anchor, Badge, Button, Code, Group, Loader, Stack, Text, Textarea } from '@mantine/core';
import { IconExternalLink, IconShieldCheck } from '@tabler/icons-react';
import { getBackendHttpBase } from '../utils';
import { getBackendAuthToken } from '@/lib/backendAuth';

interface FarcasterStatus {
  domain: string;
  manifestUrl: string;
  signTool: string;
  signed: boolean;
  fid: number | null;
  live?: boolean;
  needsPublish?: boolean;
}

export interface FarcasterManifestStepProps {
  projectId: string;
}

/** Accepts the bare `{ header, payload, signature }`, the `accountAssociation` wrapper, or a whole manifest. */
export function parseAccountAssociationPaste(text: string): { header: string; payload: string; signature: string } | null {
  try {
    const parsed = JSON.parse(text);
    const candidate = parsed?.accountAssociation ?? parsed;
    if (!candidate || typeof candidate !== 'object') return null;
    const { header, payload, signature } = candidate as Record<string, unknown>;
    if ([header, payload, signature].every((part) => typeof part === 'string' && part.length > 0)) {
      return { header: header as string, payload: payload as string, signature: signature as string };
    }
    return null;
  } catch {
    return null;
  }
}

export function FarcasterManifestStep({ projectId }: FarcasterManifestStepProps) {
  const backend = useMemo(() => getBackendHttpBase(), []);
  const endpoint = `${backend}/api/deploy/codebase/${encodeURIComponent(projectId)}/farcaster`;
  const [status, setStatus] = useState<FarcasterStatus | null>(null);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(async (method: 'GET' | 'PUT' | 'DELETE', body?: unknown) => {
    const token = await getBackendAuthToken();
    const res = await fetch(endpoint, {
      method,
      credentials: 'include',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
    return json as FarcasterStatus;
  }, [endpoint]);

  useEffect(() => {
    let cancelled = false;
    call('GET')
      .then((next) => { if (!cancelled) setStatus(next); })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [call]);

  const save = useCallback(async () => {
    const association = parseAccountAssociationPaste(paste);
    if (!association) {
      setError('Paste the JSON the manifest tool gives you: it must contain header, payload and signature.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setStatus(await call('PUT', { accountAssociation: association }));
      setPaste('');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [call, paste]);

  const remove = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await call('DELETE'));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [call]);

  if (!status && !error) {
    return (
      <Group gap="xs" data-testid="farcaster-step-loading">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">Checking the Farcaster manifest...</Text>
      </Group>
    );
  }

  return (
    <Stack gap="sm" data-testid="farcaster-step">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Text size="sm" fw={600}>Farcaster: sign your manifest</Text>
        {status?.signed ? (
          <Badge color="teal" variant="light" leftSection={<IconShieldCheck size={12} />} data-testid="farcaster-signed">
            Signed{status.fid ? ` by fid ${status.fid}` : ''}
          </Badge>
        ) : (
          <Badge color="gray" variant="light">Unsigned</Badge>
        )}
      </Group>
      <Text size="xs" c="dimmed">
        Your app already runs in the Base App. To be listed and launched inside Farcaster clients, its manifest must be
        signed with <strong>your</strong> Farcaster account: Codebase cannot sign it for you. In the manifest tool enter the
        domain {status ? <Code>{status.domain}</Code> : 'of this site'}, sign, then paste the <Code>accountAssociation</Code>{' '}
        JSON below. Saving updates the live manifest; nothing is rebuilt.
      </Text>
      {status?.needsPublish && (
        <Alert color="yellow" variant="light" py={6}>
          Saved. The live site has no manifest yet; publish again to serve it.
        </Alert>
      )}
      {status && (
        <Group gap="xs">
          <Anchor href={status.signTool} target="_blank" rel="noreferrer">
            <Button size="xs" variant="light" leftSection={<IconExternalLink size={12} />} data-testid="farcaster-sign-tool">
              Open the manifest tool
            </Button>
          </Anchor>
          <Anchor href={status.manifestUrl} target="_blank" rel="noreferrer" size="xs" data-testid="farcaster-manifest-url">
            View farcaster.json
          </Anchor>
        </Group>
      )}
      <Textarea
        label="accountAssociation"
        description='{"header": "...", "payload": "...", "signature": "..."}'
        value={paste}
        onChange={(e) => setPaste(e.currentTarget.value)}
        autosize
        minRows={3}
        maxRows={6}
        styles={{ input: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 } }}
        data-testid="farcaster-paste"
      />
      {error && (
        <Text size="xs" c="red" data-testid="farcaster-error">{error}</Text>
      )}
      <Group justify="flex-end" gap="xs">
        {status?.signed && (
          <Button size="xs" variant="subtle" color="gray" onClick={remove} disabled={busy} data-testid="farcaster-remove">
            Remove signature
          </Button>
        )}
        <Button size="xs" onClick={save} disabled={busy || !paste.trim()} loading={busy} data-testid="farcaster-save">
          Save and update manifest
        </Button>
      </Group>
    </Stack>
  );
}
