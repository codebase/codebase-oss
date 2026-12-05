'use client';

/**
 * BuilderCodeStep — the owner's own Base builder code, stored on the project.
 * Base attributes onchain activity through the ERC-8021 suffix wagmi appends
 * to every transaction; scaffold-base merges the platform code and this code
 * into it. The value is compiled into the static export, so a change applies
 * at the next publish, and the copy says so instead of implying it is live.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Anchor, Badge, Button, Code, Group, Loader, Stack, Text, TextInput } from '@mantine/core';
import { IconExternalLink, IconId } from '@tabler/icons-react';
import { getBackendHttpBase } from '../utils';
import { getBackendAuthToken } from '@/lib/backendAuth';

export interface BuilderCodeStatus {
  builderCode: string | null;
  platformCode: boolean;
  appliesOnNextPublish: boolean;
  getCodeUrl: string;
}

export const BUILDER_CODE_RE = /^bc_[A-Za-z0-9]{6,}$/;

export function BuilderCodeStep({ projectId }: { projectId: string }) {
  const backend = useMemo(() => getBackendHttpBase(), []);
  const endpoint = `${backend}/api/deploy/codebase/${encodeURIComponent(projectId)}/builder-code`;
  const [status, setStatus] = useState<BuilderCodeStatus | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNow, setSavedNow] = useState(false);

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
    return json as BuilderCodeStatus;
  }, [endpoint]);

  useEffect(() => {
    let cancelled = false;
    call('GET')
      .then((next) => { if (!cancelled) setStatus(next); })
      .catch((e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [call]);

  const save = useCallback(async () => {
    const code = draft.trim();
    if (!BUILDER_CODE_RE.test(code)) {
      setError('A builder code is bc_ followed by at least six letters or digits, for example bc_a1b2c3d4.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setStatus(await call('PUT', { builderCode: code }));
      setDraft('');
      setSavedNow(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [call, draft]);

  const remove = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await call('DELETE'));
      setSavedNow(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [call]);

  if (!status && !error) {
    return (
      <Group gap="xs" data-testid="builder-code-loading">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">Checking your builder code...</Text>
      </Group>
    );
  }

  return (
    <Stack gap="sm" data-testid="builder-code-step">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Text size="sm" fw={600}>Your builder code</Text>
        {status?.builderCode ? (
          <Badge color="teal" variant="light" leftSection={<IconId size={12} />} data-testid="builder-code-set">
            {status.builderCode}
          </Badge>
        ) : (
          <Badge color="gray" variant="light" data-testid="builder-code-unset">Not set</Badge>
        )}
      </Group>
      <Text size="xs" c="dimmed">
        Every transaction your app sends carries this code in its ERC-8021 attribution suffix, so Base credits the
        activity to you{status?.platformCode ? ' alongside the Codebase platform code' : ''}. It is compiled into the
        site, so a change takes effect at your next publish. Get yours at{' '}
        <Anchor href={status?.getCodeUrl || 'https://base.dev'} target="_blank" rel="noreferrer" size="xs" data-testid="builder-code-get">
          base.dev <IconExternalLink size={10} style={{ verticalAlign: 'middle' }} />
        </Anchor>{' '}
        under Builder Codes.
      </Text>
      {savedNow && (
        <Text size="xs" c="yellow.4" data-testid="builder-code-next-publish">
          Saved. Publish again to ship it in the live build.
        </Text>
      )}
      <Group gap="xs" align="flex-end" wrap="nowrap">
        <TextInput
          label={status?.builderCode ? 'Replace code' : 'Builder code'}
          placeholder="bc_a1b2c3d4"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          size="xs"
          style={{ flex: 1 }}
          styles={{ input: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' } }}
          data-testid="builder-code-input"
        />
        <Button size="xs" onClick={save} disabled={busy || !draft.trim()} loading={busy} data-testid="builder-code-save">
          Save
        </Button>
        {status?.builderCode && (
          <Button size="xs" variant="subtle" color="gray" onClick={remove} disabled={busy} data-testid="builder-code-remove">
            Remove
          </Button>
        )}
      </Group>
      {error && (
        <Text size="xs" c="red" data-testid="builder-code-error">{error}</Text>
      )}
      {!status?.builderCode && !status?.platformCode && (
        <Text size="xs" c="dimmed">
          Without a code, transactions are sent with no attribution suffix; nothing else changes. Looks like{' '}
          <Code>bc_a1b2c3d4</Code>.
        </Text>
      )}
    </Stack>
  );
}
