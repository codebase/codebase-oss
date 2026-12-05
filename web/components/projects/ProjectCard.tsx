'use client';

import { Text, Group, Badge, ActionIcon, useMantineColorScheme } from '@mantine/core';
import { IconStar, IconStarFilled, IconClock, IconCode, IconHammer, IconLock, IconWorld, IconTemplate } from '@tabler/icons-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { addFavorite, removeFavorite } from '@/lib/favoritesClient';
import { ProjectActions } from './ProjectActions';

interface ProjectCardProps {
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
  isFavorited?: boolean;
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
    month: 'short',
    day: 'numeric',
    year: 'numeric',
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

export function ProjectCard({
  projectId,
  uuid,
  name,
  description,
  createdAt,
  updatedAt,
  status,
  model,
  visibility,
  fileCount,
  buildCount,
  isFavorited = false,
  isTemplate = false,
  folderId,
  userId,
}: ProjectCardProps) {
  const { colorScheme } = useMantineColorScheme();
  const locale = useLocale();
  const t = useTranslations('projects');
  const isDark = colorScheme === 'dark';


  const handleToggleFavorite = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isFavorited) {
      await removeFavorite({ userId, targetId: projectId });
    } else {
      await addFavorite({ userId, targetType: 'project', targetId: projectId, label: name });
    }
  };

  const statusColor = STATUS_COLORS[status] || '#666';

  return (
    <Link href={`/workspace/${uuid}`} style={{ textDecoration: 'none', color: 'inherit' }}>
      <div
        style={{
          padding: '16px 20px',
          borderRadius: 12,
          border: `1px solid ${isDark ? '#1a1a1a' : '#e8e8e8'}`,
          backgroundColor: isDark ? '#0a0a0a' : '#fff',
          transition: 'all 0.15s ease',
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          height: '100%',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = isDark ? '#333' : '#d0d0d0';
          e.currentTarget.style.transform = 'translateY(-1px)';
          e.currentTarget.style.boxShadow = isDark
            ? '0 4px 20px rgba(0,0,0,0.4)'
            : '0 4px 20px rgba(0,0,0,0.06)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = isDark ? '#1a1a1a' : '#e8e8e8';
          e.currentTarget.style.transform = 'translateY(0)';
          e.currentTarget.style.boxShadow = 'none';
        }}
      >
        {/* Header row */}
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <Text size="sm" fw={600} c={isDark ? '#eee' : '#111'} truncate>
              {name}
            </Text>
          </div>
          <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
            <ActionIcon
              variant="subtle"
              size="sm"
              color={isFavorited ? 'yellow' : 'gray'}
              onClick={handleToggleFavorite}
              style={{ opacity: isFavorited ? 1 : 0.4 }}
            >
              {isFavorited ? <IconStarFilled size={14} /> : <IconStar size={14} />}
            </ActionIcon>
            <ProjectActions
              projectId={projectId}
              uuid={uuid}
              name={name}
              visibility={visibility}
              isTemplate={isTemplate}
              folderId={folderId}
              userId={userId}
            />
          </Group>
        </Group>

        {/* Description */}
        {description && (
          <Text size="xs" c="dimmed" lineClamp={2} style={{ lineHeight: 1.55, opacity: 0.8 }}>
            {description}
          </Text>
        )}

        {/* Status + Model + Visibility row */}
        <Group gap={6}>
          {/* Status dot + label */}
          <Badge
            size="xs"
            variant="light"
            styles={{
              root: {
                backgroundColor: `${statusColor}12`,
                color: statusColor,
                border: `1px solid ${statusColor}25`,
                textTransform: 'capitalize',
                fontWeight: 500,
                paddingLeft: 6,
                paddingRight: 8,
              },
            }}
            leftSection={
              <div
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  backgroundColor: statusColor,
                }}
              />
            }
          >
            {getStatusLabel(status, t)}
          </Badge>
          {model && (
            <Badge
              size="xs"
              variant="light"
              color="gray"
              styles={{
                root: {
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
                  color: isDark ? '#777' : '#666',
                  border: `1px solid ${isDark ? '#222' : '#e5e5e5'}`,
                  fontWeight: 400,
                  fontSize: 10,
                },
              }}
            >
              {model}
            </Badge>
          )}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
            {isTemplate && (
              <IconTemplate size={12} style={{ color: isDark ? '#818cf8' : '#6366f1' }} />
            )}
            {visibility === 'private' ? (
              <IconLock size={12} style={{ color: isDark ? '#444' : '#bbb' }} />
            ) : (
              <IconWorld size={12} style={{ color: isDark ? '#4a9eff' : '#2563eb' }} />
            )}
          </div>
        </Group>

        {/* Footer: dates + stats */}
        <Group
          justify="space-between"
          style={{
            marginTop: 'auto',
            paddingTop: 8,
            borderTop: `1px solid ${isDark ? '#141414' : '#f0f0f0'}`,
          }}
        >
          <Group gap={10}>
            <Text size="xs" c="dimmed" style={{ opacity: 0.6, fontSize: 11 }}>
              {formatDate(createdAt, locale)}
            </Text>
            <Group gap={4} style={{ opacity: 0.5 }}>
              <IconClock size={11} />
              <Text size="xs" c="dimmed" style={{ fontSize: 11 }}>
                {getTimeAgo(updatedAt, t)}
              </Text>
            </Group>
          </Group>
          <Group gap={8}>
            {(fileCount ?? 0) > 0 && (
              <Group gap={3} style={{ opacity: 0.4 }}>
                <IconCode size={11} />
                <Text size="10px" c="dimmed">
                  {fileCount}
                </Text>
              </Group>
            )}
            {(buildCount ?? 0) > 0 && (
              <Group gap={3} style={{ opacity: 0.4 }}>
                <IconHammer size={11} />
                <Text size="10px" c="dimmed">
                  {buildCount}
                </Text>
              </Group>
            )}
          </Group>
        </Group>
      </div>
    </Link>
  );
}
