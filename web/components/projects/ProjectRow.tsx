'use client';

import { Text, Group, Badge, useMantineColorScheme } from '@mantine/core';
import { IconClock } from '@tabler/icons-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ProjectActions } from './ProjectActions';

interface ProjectRowProps {
  projectId: string;
  uuid: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
  status: string;
  model?: string;
  provider?: string;
  visibility: 'private' | 'public' | 'unlisted';
  fileCount?: number;
  buildCount?: number;
  sessionId?: string;
  isTemplate?: boolean;
  folderId?: string | null;
  userId: string;
}

const STATUS_COLORS: Record<string, string> = {
  created: '#3b82f6',
  building: '#f59e0b',
  completed: '#22c55e',
  failed: '#ef4444',
};

function formatDate(ts: number, locale: string): string {
  return new Date(ts).toLocaleDateString(locale, {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function getTimeAgo(ts: number, t: ReturnType<typeof useTranslations<'projects'>>): string {
  const diff = Date.now() - ts;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return t('time.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('time.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t('time.daysAgo', { count: days });
  return t('time.monthsAgo', { count: Math.floor(days / 30) });
}

function getStatusLabel(status: string, t: ReturnType<typeof useTranslations<'projects'>>): string {
  switch (status) {
    case 'created':
      return t('status.created');
    case 'building':
      return t('status.building');
    case 'completed':
      return t('status.completed');
    case 'failed':
      return t('status.failed');
    default:
      return status;
  }
}

export function ProjectRow({
  projectId, uuid, name, status, model, visibility,
  createdAt, updatedAt, fileCount, buildCount, sessionId, isTemplate, folderId, userId,
}: ProjectRowProps) {
  const { colorScheme } = useMantineColorScheme();
  const locale = useLocale();
  const t = useTranslations('projects');
  const isDark = colorScheme === 'dark';

  return (
    <Link href={`/workspace/${uuid}`} style={{ textDecoration: 'none', color: 'inherit' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '2fr 100px 140px 140px 140px 60px 60px 40px',
          alignItems: 'center',
          padding: '10px 16px',
          borderBottom: `1px solid ${isDark ? '#1a1a1a' : '#eee'}`,
          transition: 'background-color 0.12s ease',
          cursor: 'pointer',
          fontSize: 13,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = 'transparent';
        }}
      >
        {/* Name */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
          <Text size="sm" fw={500} truncate c={isDark ? '#e0e0e0' : '#111'}>
            {name}
          </Text>
          {sessionId && (
            <Text size="10px" c="dimmed" style={{ fontFamily: 'monospace', opacity: 0.5, flexShrink: 0 }}>
              {sessionId.slice(0, 8)}
            </Text>
          )}
        </div>

        {/* Status */}
        <div>
          <Badge
            size="xs"
            variant="light"
            styles={{
              root: {
                backgroundColor: `${STATUS_COLORS[status] || '#666'}15`,
                color: STATUS_COLORS[status] || '#666',
                border: `1px solid ${STATUS_COLORS[status] || '#666'}30`,
                textTransform: 'capitalize',
                fontWeight: 500,
              },
            }}
          >
            {getStatusLabel(status, t)}
          </Badge>
        </div>

        {/* Model */}
        <Text size="xs" c="dimmed" truncate>{model || '—'}</Text>

        {/* Created */}
        <Text size="xs" c="dimmed">{formatDate(createdAt, locale)}</Text>

        {/* Updated */}
        <Group gap={4} style={{ opacity: 0.6 }}>
          <IconClock size={11} />
          <Text size="xs" c="dimmed">{getTimeAgo(updatedAt, t)}</Text>
        </Group>

        {/* Files */}
        <Text size="xs" c="dimmed" ta="center">{fileCount ?? 0}</Text>

        {/* Builds */}
        <Text size="xs" c="dimmed" ta="center">{buildCount ?? 0}</Text>

        {/* Actions */}
        <div onClick={(e) => e.preventDefault()}>
          <ProjectActions
            projectId={projectId}
            uuid={uuid}
            name={name}
            visibility={visibility}
            isTemplate={isTemplate}
            folderId={folderId}
            userId={userId}
          />
        </div>
      </div>
    </Link>
  );
}
