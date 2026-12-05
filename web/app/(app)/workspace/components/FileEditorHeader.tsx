'use client';

import { Group, Text, ActionIcon, Tooltip, SegmentedControl, Badge } from '@mantine/core';
import {
  IconX, IconCopy, IconCheck, IconDeviceFloppy,
  IconWand, IconChevronRight, IconEye, IconCode,
} from '@tabler/icons-react';
import { CopyButton } from '@mantine/core';
import type { FileInfo, EditorMode, ColorScheme } from '../types';
import { getFileIcon } from '../utils';

export interface FileEditorHeaderProps {
  file: FileInfo;
  mode: EditorMode;
  isModified: boolean;
  isSaving: boolean;
  isDark: boolean;
  colors: ColorScheme;
  content: string;
  onModeChange: (mode: EditorMode) => void;
  onSave: () => void;
  onClose: () => void;
  onSuggest: () => void;
}

export function FileEditorHeader({
  file,
  mode,
  isModified,
  isSaving,
  isDark,
  colors,
  content,
  onModeChange,
  onSave,
  onClose,
  onSuggest,
}: FileEditorHeaderProps) {
  // Build breadcrumb from path
  const segments = file.path.split('/');

  return (
    <Group
      px="sm"
      py={6}
      justify="space-between"
      align="center"
      wrap="nowrap"
      gap="xs"
      style={{
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: isDark ? '#0c0c0c' : '#eef0f4',
        flexShrink: 0,
        minHeight: 38,
      }}
    >
      {/* Left: breadcrumb path */}
      <Group gap={4} align="center" wrap="nowrap" style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
        {getFileIcon(file.name, colors.textMuted, 15)}
        <Group gap={2} align="center" wrap="nowrap" style={{ overflow: 'hidden' }}>
          {segments.map((seg, i) => (
            <Group key={i} gap={2} align="center" wrap="nowrap">
              {i > 0 && <IconChevronRight size={10} color={colors.textMuted} style={{ flexShrink: 0, opacity: 0.5 }} />}
              <Text
                size="xs"
                c={i === segments.length - 1 ? colors.text : colors.textMuted}
                fw={i === segments.length - 1 ? 600 : 400}
                style={{
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  fontFamily: 'monospace',
                  fontSize: 11,
                }}
              >
                {seg}
              </Text>
            </Group>
          ))}
        </Group>
        {isModified && (
          <Badge size="xs" color="blue" variant="dot" style={{ flexShrink: 0 }}>
            Modified
          </Badge>
        )}
      </Group>

      {/* Center: mode toggle */}
      <SegmentedControl
        size="xs"
        value={mode}
        onChange={(v) => onModeChange(v as EditorMode)}
        data={[
          {
            value: 'view',
            label: (
              <Group gap={4} align="center" wrap="nowrap">
                <IconEye size={13} />
                <Text size="xs">View</Text>
              </Group>
            ),
          },
          {
            value: 'advanced',
            label: (
              <Group gap={4} align="center" wrap="nowrap">
                <IconCode size={13} />
                <Text size="xs">Edit</Text>
              </Group>
            ),
          },
        ]}
        styles={{
          root: {
            backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
            border: `1px solid ${colors.border}`,
            borderRadius: 6,
            padding: 2,
          },
          label: {
            padding: '2px 8px',
            fontSize: 11,
          },
          indicator: {
            backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
            borderRadius: 4,
          },
        }}
      />

      {/* Right: action buttons */}
      <Group gap={4} align="center" wrap="nowrap" style={{ flexShrink: 0 }}>
        {/* AI Suggestion */}
        <Tooltip label="AI Suggestions" withArrow position="bottom" openDelay={300}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="violet"
            onClick={onSuggest}
          >
            <IconWand size={14} />
          </ActionIcon>
        </Tooltip>

        {/* Copy */}
        <CopyButton value={content}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? 'Copied!' : 'Copy'} withArrow position="bottom" openDelay={300}>
              <ActionIcon
                size="sm"
                variant="subtle"
                color={copied ? 'teal' : 'gray'}
                onClick={copy}
              >
                {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>

        {/* Save */}
        {mode === 'advanced' && (
          <Tooltip label={isModified ? 'Save (⌘S)' : 'No changes'} withArrow position="bottom" openDelay={300}>
            <ActionIcon
              size="sm"
              variant={isModified ? 'light' : 'subtle'}
              color={isModified ? 'blue' : 'gray'}
              onClick={onSave}
              loading={isSaving}
              disabled={!isModified || isSaving}
            >
              <IconDeviceFloppy size={14} />
            </ActionIcon>
          </Tooltip>
        )}

        {/* Close */}
        <Tooltip label="Close editor" withArrow position="bottom" openDelay={300}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            onClick={onClose}
          >
            <IconX size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}
