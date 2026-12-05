'use client';

import { Select, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { setLocaleAction } from '@/i18n/actions';
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  isSupportedLocale,
} from '@/i18n/config';

const OPTIONS = SUPPORTED_LOCALES.map((value) => ({
  value,
  label: LOCALE_LABELS[value],
}));

export function LanguageSelector() {
  const t = useTranslations('settings.language');
  const currentLocale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Stack gap="xs">
      <Select
        data={OPTIONS}
        value={currentLocale}
        disabled={pending}
        allowDeselect={false}
        searchable
        nothingFoundMessage="—"
        aria-label={t('label')}
        onChange={(value) => {
          if (!isSupportedLocale(value)) return;
          if (value === currentLocale) return;
          // Server action runs inside a transition so React keeps the
          // current UI interactive (Select disabled, no full-page spinner)
          // until the new locale's messages are streamed in.
          startTransition(() => {
            void setLocaleAction(value)
              .then(() => {
                router.refresh();
                notifications.show({
                  title: t('saved'),
                  message: LOCALE_LABELS[value],
                  color: 'green',
                });
              })
              .catch(() => {
                notifications.show({
                  title: t('saveError'),
                  message: t('label'),
                  color: 'red',
                });
              });
          });
        }}
      />
    </Stack>
  );
}
