'use client';

import { Badge, useMantineColorScheme } from '@mantine/core';
import { useTranslations } from 'next-intl';

export function SettingsSaveStatus({
  state,
}: {
  state: 'idle' | 'saving' | 'saved' | 'error';
}) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('settings.saveStatus');
  const isDark = colorScheme === 'dark';

  if (state === 'idle') {
    return null;
  }

  if (state === 'saving') {
    return (
      <Badge variant="light" color="gray" styles={{ root: { background: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)' } }}>
        {t('saving')}
      </Badge>
    );
  }

  if (state === 'saved') {
    return (
      <Badge variant="light" color="green" styles={{ root: { background: isDark ? 'rgba(34,197,94,0.16)' : 'rgba(34,197,94,0.1)' } }}>
        {t('saved')}
      </Badge>
    );
  }

  return (
    <Badge variant="light" color="red" styles={{ root: { background: isDark ? 'rgba(239,68,68,0.16)' : 'rgba(239,68,68,0.1)' } }}>
      {t('error')}
    </Badge>
  );
}
