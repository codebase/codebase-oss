'use client';

import {
  ActionIcon,
  Box,
  Code,
  CopyButton,
  Group,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import classes from './InstallCommandBlock.module.css';

type InstallCommandBlockProps = {
  command: string;
  compact?: boolean;
  label: string;
};

export function InstallCommandBlock({ command, compact = false, label }: InstallCommandBlockProps) {
  const copyControl = (
    <CopyButton value={command} timeout={1600}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? 'Copied' : `Copy ${label} command`} withArrow>
          <ActionIcon
            className={compact ? classes.compactCopyButton : undefined}
            aria-label={copied ? `${label} command copied` : `Copy ${label} command`}
            color={copied ? 'green' : 'gray'}
            onClick={copy}
            size="sm"
            variant="subtle"
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );

  return (
    <Box
      className={compact ? classes.compactCard : undefined}
      data-install-command
      data-compact={compact || undefined}
      style={{
        border: '1px solid light-dark(rgba(15,23,42,0.10), rgba(255,255,255,0.12))',
        borderRadius: 8,
        padding: compact ? undefined : '10px 12px',
        background: 'light-dark(rgba(248,250,252,0.82), rgba(15,23,42,0.72))',
        width: compact ? '100%' : undefined,
        maxWidth: compact ? 500 : '100%',
      }}
    >
      <Group justify={compact ? 'center' : 'space-between'} align="center" gap="xs" wrap="nowrap">
        <Text size="xs" fw={700} c="dimmed" ta={compact ? 'center' : undefined} tt="uppercase">
          {label}
        </Text>
        {!compact && copyControl}
      </Group>
      <Box
        className={compact ? classes.compactCommandRow : undefined}
        mt={4}
        style={{
          minHeight: 28,
          display: compact ? undefined : 'flex',
          alignItems: 'center',
          justifyContent: compact ? undefined : 'flex-start',
        }}
      >
        <Box
          className={compact ? classes.compactCommandViewport : undefined}
          style={{
            minWidth: 0,
            maxWidth: '100%',
            overflowX: compact ? undefined : 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          <Code
            className={compact ? classes.compactCode : undefined}
            style={{
              display: 'inline-block',
              fontFamily: 'var(--font-mono, monospace)',
              maxWidth: '100%',
              whiteSpace: compact ? undefined : 'nowrap',
            }}
          >
            {command}
          </Code>
        </Box>
        {compact && (
          <Box className={classes.compactCopyControl}>
            {copyControl}
          </Box>
        )}
      </Box>
    </Box>
  );
}
