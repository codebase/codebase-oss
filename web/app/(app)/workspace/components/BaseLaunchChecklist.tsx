'use client';

/**
 * BaseLaunchChecklist — what comes after a successful "Publish to Base".
 *
 * Publishing puts the app on its stable URL; it does not list it anywhere.
 * The steps that make it discoverable are the owner's to take, so the
 * checklist hands them everything pre-filled: the live URL with a QR code
 * (the Base App is mobile-first), the Base.dev listing fields within their
 * limits with copy buttons, the builder code that earns attribution, the
 * optional Farcaster manifest signature, and share intents for Farcaster
 * and X. Every line here is true today: nothing is "listed automatically".
 */
import { useMemo } from 'react';
import { ActionIcon, Anchor, Badge, Button, CopyButton, Divider, Group, Stack, Text, TextInput, Tooltip } from '@mantine/core';
import { IconBrandX, IconCheck, IconCopy, IconExternalLink, IconListDetails, IconQrcode } from '@tabler/icons-react';
import { encodeQr } from '@/lib/qrSvg';
import { shareLinks, type BaseListing } from '@/lib/baseLaunch';
import { BuilderCodeStep } from './BuilderCodeStep';
import { FarcasterManifestStep } from './FarcasterManifestStep';

export interface BaseLaunchChecklistProps {
  projectId: string;
  url: string;
  listing: BaseListing | null;
}

/** The live URL as a QR code: rendered inline so it needs no image request. */
export function QrCode({ value, size = 132, label }: { value: string; size?: number; label: string }) {
  const code = useMemo(() => encodeQr(value), [value]);
  const margin = 2;
  const extent = code.size + margin * 2;
  const path = useMemo(() => {
    const parts: string[] = [];
    for (let row = 0; row < code.size; row += 1) {
      for (let col = 0; col < code.size; col += 1) {
        if (code.modules[row]?.[col]) parts.push(`M${col + margin} ${row + margin}h1v1h-1z`);
      }
    }
    return parts.join('');
  }, [code]);
  return (
    <svg
      viewBox={`0 0 ${extent} ${extent}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      data-testid="launch-qr"
      style={{ borderRadius: 8, display: 'block' }}
    >
      <rect width={extent} height={extent} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

function CopyField({ label, value, limit, testId }: { label: string; value: string; limit?: number; testId: string }) {
  const count = limit ? `${value.length}/${limit}` : null;
  return (
    <TextInput
      label={count ? `${label} (${count})` : label}
      value={value}
      readOnly
      size="xs"
      data-testid={testId}
      styles={{ input: { fontSize: 12 } }}
      rightSection={(
        <CopyButton value={value}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? 'Copied' : `Copy ${label.toLowerCase()}`} withArrow>
              <ActionIcon variant="subtle" color={copied ? 'teal' : 'gray'} size="sm" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`} data-testid={`${testId}-copy`}>
                {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>
      )}
    />
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Stack gap="xs">
      <Group gap={8} wrap="nowrap">
        <Badge circle size="md" variant="light" color="blue">{n}</Badge>
        <Text size="sm" fw={600}>{title}</Text>
      </Group>
      {children}
    </Stack>
  );
}

export function BaseLaunchChecklist({ projectId, url, listing }: BaseLaunchChecklistProps) {
  const share = useMemo(() => shareLinks({ name: listing?.name || projectId, tagline: listing?.tagline, url }), [listing, projectId, url]);

  return (
    <Stack gap="md" data-testid="base-launch-checklist">
      <Step n={1} title="Your app is live">
        <Group align="flex-start" wrap="nowrap" gap="md">
          <QrCode value={url} label={`QR code for ${url}`} />
          <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
            <Anchor href={url} target="_blank" rel="noreferrer" size="sm" fw={600} data-testid="launch-url" style={{ wordBreak: 'break-all' }}>
              {url.replace(/^https:\/\//, '')} <IconExternalLink size={12} style={{ verticalAlign: 'middle' }} />
            </Anchor>
            <Text size="xs" c="dimmed">
              <IconQrcode size={12} style={{ verticalAlign: 'middle' }} /> Scan to open it in the Base App on your phone.
            </Text>
            <CopyButton value={url}>
              {({ copied, copy }) => (
                <Button size="xs" variant="light" leftSection={copied ? <IconCheck size={13} /> : <IconCopy size={13} />} onClick={copy} data-testid="launch-copy-url">
                  {copied ? 'Copied' : 'Copy URL'}
                </Button>
              )}
            </CopyButton>
          </Stack>
        </Group>
      </Step>

      <Divider />

      <Step n={2} title="List it on Base.dev">
        <Text size="xs" c="dimmed">
          Registering the app on Base.dev with your builder code is what makes it discoverable in the Base App and
          earns Base builder rewards for its onchain activity. The form is manual; these fields are ready to paste.
        </Text>
        {listing ? (
          <Stack gap={6} data-testid="launch-listing">
            <CopyField label="Name" value={listing.name} limit={listing.limits.name} testId="listing-name" />
            <CopyField label="Tagline" value={listing.tagline} limit={listing.limits.tagline} testId="listing-tagline" />
            <CopyField label="Description" value={listing.description} limit={listing.limits.description} testId="listing-description" />
            <CopyField label="Category" value={listing.category} testId="listing-category" />
            <CopyField label="Primary URL" value={listing.primaryUrl} testId="listing-url" />
            {listing.iconUrl && <CopyField label="Icon, 1024x1024 PNG" value={listing.iconUrl} testId="listing-icon" />}
            {listing.ogImageUrl && <CopyField label="Social image, 1200x630" value={listing.ogImageUrl} testId="listing-og" />}
          </Stack>
        ) : (
          <Text size="xs" c="yellow.4" data-testid="launch-listing-missing">
            Listing details were not generated for this publish. Use the live URL above as the primary URL and
            publish again to get the rest pre-filled.
          </Text>
        )}
        <Anchor href={listing?.baseDevUrl || 'https://base.dev'} target="_blank" rel="noreferrer" data-testid="launch-base-dev">
          <Button size="xs" leftSection={<IconListDetails size={13} />} rightSection={<IconExternalLink size={12} />}>
            Open Base.dev
          </Button>
        </Anchor>
      </Step>

      <Divider />

      <Step n={3} title="Attribution">
        <BuilderCodeStep projectId={projectId} />
      </Step>

      <Divider />

      <Step n={4} title="Farcaster (optional)">
        <FarcasterManifestStep projectId={projectId} />
      </Step>

      <Divider />

      <Step n={5} title="Share it">
        <CopyField label="Post text" value={share.text} testId="share-text" />
        <Group gap="xs">
          <Anchor href={share.farcaster} target="_blank" rel="noreferrer" data-testid="share-farcaster">
            <Button size="xs" variant="light" rightSection={<IconExternalLink size={12} />}>Cast on Farcaster</Button>
          </Anchor>
          <Anchor href={share.x} target="_blank" rel="noreferrer" data-testid="share-x">
            <Button size="xs" variant="light" leftSection={<IconBrandX size={13} />} rightSection={<IconExternalLink size={12} />}>Post on X</Button>
          </Anchor>
        </Group>
      </Step>
    </Stack>
  );
}
