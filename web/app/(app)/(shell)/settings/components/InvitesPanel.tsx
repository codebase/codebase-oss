'use client';

import { Badge, Box, Button, CopyButton, Group, Stack, Text, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';

function ago(ts: number): string {
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

export function InvitesPanel() {
  const codes = useQuery(api.invites.getMyInviteCodes, {});
  const settings = useQuery(api.invites.getLaunchMode, {});

  const isInviteOnly = settings?.launchMode === 'invite-only';
  const available = codes?.filter((c) => !c.used) ?? [];
  const used = codes?.filter((c) => c.used) ?? [];

  return (
    <Stack gap="md">
      <Box>
        <Text size="sm" fw={600}>Your invite codes</Text>
        <Text size="xs" c="dimmed">
          {isInviteOnly
            ? 'Codebase is invite-only right now. Share your codes with friends to let them join.'
            : 'Share codes with friends. They get linked to your account for referral credit.'}
        </Text>
      </Box>

      {codes === undefined ? (
        <Text size="sm" c="dimmed">Loading...</Text>
      ) : codes.length === 0 ? (
        <Text size="sm" c="dimmed">No invite codes yet. They are generated when your account is created.</Text>
      ) : (
        <Stack gap="xs">
          <Text size="xs" fw={600} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.06em' }}>
            Available ({available.length})
          </Text>
          {available.map((c) => (
            <Group key={c.code} gap="sm" style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)' }}>
              <Text size="sm" ff="monospace" fw={600} style={{ letterSpacing: 1.5, flex: 1 }}>
                {c.code}
              </Text>
              <CopyButton value={c.code} timeout={2000}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Copied' : 'Copy code'}>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color={copied ? 'teal' : 'gray'}
                      onClick={copy}
                      leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  </Tooltip>
                )}
              </CopyButton>
            </Group>
          ))}

          {used.length > 0 && (
            <>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" mt="sm" style={{ letterSpacing: '0.06em' }}>
                Used ({used.length})
              </Text>
              {used.map((c) => (
                <Group key={c.code} gap="sm" style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.04)', background: 'rgba(255,255,255,0.01)', opacity: 0.6 }}>
                  <Text size="sm" ff="monospace" style={{ letterSpacing: 1.5, flex: 1, textDecoration: 'line-through' }}>
                    {c.code}
                  </Text>
                  <Badge size="xs" color="gray" variant="light">
                    used {c.usedAt ? ago(c.usedAt) : ''}
                  </Badge>
                </Group>
              ))}
            </>
          )}
        </Stack>
      )}
    </Stack>
  );
}
