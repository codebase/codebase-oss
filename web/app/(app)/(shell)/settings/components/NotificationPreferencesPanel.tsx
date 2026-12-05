'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Group, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBell, IconBellRinging, IconCreditCard, IconLock, IconRocket, IconWorld } from '@tabler/icons-react';
import { SettingsSaveStatus } from './SettingsSaveStatus';
import { SettingsSection } from './SettingsSection';
import { getPushConfig, setBuildNotifyPref } from '@/lib/push';

/**
 * Self-contained toggle for "email me when builds finish". Decoupled from the
 * email-prefs mutation because it uses the lightweight /push/build-pref route.
 */
function BuildCompleteToggle({ isDark, shellBorder, mutedSurface }: { isDark: boolean; shellBorder: string; mutedSurface: string }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getPushConfig().then((cfg) => {
      if (!alive || !cfg) return;
      setEnabled(cfg.notifyBuildComplete === true);
    });
    return () => { alive = false; };
  }, []);

  const onChange = async (checked: boolean) => {
    const previous = enabled;
    setEnabled(checked); // optimistic
    setBusy(true);
    try {
      const saved = await setBuildNotifyPref(checked);
      if (!saved) {
        setEnabled(previous);
        notifications.show({
          title: 'Notification preference not saved',
          message: 'Your previous setting is still active. Please try again.',
          color: 'red',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box style={{ padding: '14px 16px', borderRadius: 8, border: `1px solid ${shellBorder}`, backgroundColor: mutedSurface }}>
      <Group justify="space-between" align="flex-start" gap="md" wrap="nowrap">
        <Group align="flex-start" gap="sm" style={{ minWidth: 0 }}>
          <IconBellRinging size={18} style={{ color: isDark ? '#60a5fa' : '#2563eb', marginTop: 2, flexShrink: 0 }} />
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text size="sm" fw={700}>Build finished</Text>
            <Text size="xs" c="dimmed" style={{ lineHeight: 1.5 }}>
              Get an email when your build completes, so you can leave the page while it runs.
            </Text>
          </Stack>
        </Group>
        <Switch checked={enabled} disabled={busy} aria-label="Notify me when builds finish" onChange={(e) => onChange(e.currentTarget.checked)} />
      </Group>
    </Box>
  );
}

export type NotificationPreferenceKey =
  | 'notifyDeploySuccess'
  | 'notifyDeployFailure'
  | 'notifyDomainStatus'
  | 'notifyInvoiceFailures'
  | 'notifySecurityAlerts'
  | 'notifyIncidentEmails';

export type NotificationPreferencesState = Record<NotificationPreferenceKey, boolean>;

type PreferencesWithNotifications = NotificationPreferencesState & Record<string, unknown>;

type NotificationPreferencesPanelProps = {
  prefs: PreferencesWithNotifications;
  onToggle: (key: NotificationPreferenceKey, checked: boolean) => void;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  disabled: boolean;
  isDark: boolean;
  shellBorder: string;
  mutedSurface: string;
};

const NOTIFICATION_OPTIONS: Array<{
  key: NotificationPreferenceKey;
  title: string;
  description: string;
  icon: typeof IconBell;
}> = [
  {
    key: 'notifyDeploySuccess',
    title: 'Deploy success',
    description: 'Email when a publish or hosted deployment completes successfully.',
    icon: IconRocket,
  },
  {
    key: 'notifyDeployFailure',
    title: 'Deploy failure',
    description: 'Email when deploy, publish, or preview smoke checks fail after a build.',
    icon: IconAlertTriangle,
  },
  {
    key: 'notifyDomainStatus',
    title: 'Domain status',
    description: 'Email when DNS verification, CNAME checks, or TLS provisioning changes state.',
    icon: IconWorld,
  },
  {
    key: 'notifyInvoiceFailures',
    title: 'Invoice failures',
    description: 'Email when Stripe reports failed payment, dunning, pause, or billing recovery events.',
    icon: IconCreditCard,
  },
  {
    key: 'notifySecurityAlerts',
    title: 'Security alerts',
    description: 'Email for credential, API key, account access, and suspicious session events.',
    icon: IconLock,
  },
  {
    key: 'notifyIncidentEmails',
    title: 'Incident emails',
    description: 'Email for production incidents affecting builds, deploys, CDN, or account access.',
    icon: IconBell,
  },
];

export function NotificationPreferencesPanel({
  prefs,
  onToggle,
  saveState,
  disabled,
  isDark,
  shellBorder,
  mutedSurface,
}: NotificationPreferencesPanelProps) {
  return (
    <SettingsSection
      title="Notification preferences"
      description="Choose which account, deployment, billing, and incident events should reach your inbox."
    >
      <Stack gap="md">
        <BuildCompleteToggle isDark={isDark} shellBorder={shellBorder} mutedSurface={mutedSurface} />

        <Alert color="blue" title="Safety and compliance mail">
          Security alerts, invoice failures, and incident emails are saved as preferences. Legally required notices and account-safety messages may still be sent even when routine email is muted.
        </Alert>

        <Stack gap="sm">
          {NOTIFICATION_OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <Box
                key={option.key}
                style={{
                  padding: '14px 16px',
                  borderRadius: 8,
                  border: `1px solid ${shellBorder}`,
                  backgroundColor: mutedSurface,
                }}
              >
                <Group justify="space-between" align="flex-start" gap="md" wrap="nowrap">
                  <Group align="flex-start" gap="sm" style={{ minWidth: 0 }}>
                    <Icon
                      size={18}
                      style={{
                        color: isDark ? '#60a5fa' : '#2563eb',
                        marginTop: 2,
                        flexShrink: 0,
                      }}
                    />
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text size="sm" fw={700}>{option.title}</Text>
                      <Text size="xs" c="dimmed" style={{ lineHeight: 1.5 }}>
                        {option.description}
                      </Text>
                    </Stack>
                  </Group>
                  <Switch
                    checked={prefs[option.key]}
                    disabled={disabled}
                    aria-label={option.title}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      onToggle(option.key, checked);
                    }}
                  />
                </Group>
              </Box>
            );
          })}
        </Stack>

        <SettingsSaveStatus state={saveState} />
      </Stack>
    </SettingsSection>
  );
}
