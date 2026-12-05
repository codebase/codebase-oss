'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import {
  Alert,
  Button,
  Group,
  NumberInput,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconInfoCircle } from '@tabler/icons-react';

type ConfigRow = {
  promoCode: string;
  annualBonusPct: number;
  monthlySavingsLabel: string;
  annualDiscountCopy: string;
  founderBannerTitle: string;
  founderBannerCopy: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  updatedAt?: number;
};

export function ConfigTab({ externalId }: { externalId: string }) {
  const config = useQuery(
    api.admin.pricingConfig.get,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as ConfigRow | undefined;

  const update = useMutation(api.admin.pricingConfig.update);

  const [draft, setDraft] = useState<ConfigRow | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config && !draft) setDraft(config);
  }, [config, draft]);

  const isDirty =
    !!config && !!draft && JSON.stringify({ ...config, updatedAt: 0 }) !== JSON.stringify({ ...draft, updatedAt: 0 });

  const handleSave = async () => {
    if (!draft || !externalId) return;
    if (!reason.trim()) {
      notifications.show({ color: 'red', title: 'Reason required', message: 'Audit log needs a reason.' });
      return;
    }
    setSaving(true);
    try {
      await update({
        callerExternalId: externalId,
        promoCode: draft.promoCode,
        annualBonusPct: draft.annualBonusPct,
        monthlySavingsLabel: draft.monthlySavingsLabel,
        annualDiscountCopy: draft.annualDiscountCopy,
        founderBannerTitle: draft.founderBannerTitle,
        founderBannerCopy: draft.founderBannerCopy,
        heroEyebrow: draft.heroEyebrow,
        heroTitle: draft.heroTitle,
        heroSubtitle: draft.heroSubtitle,
        reason: reason.trim(),
      });
      notifications.show({ color: 'teal', title: 'Saved', message: 'Pricing config updated.' });
      setReason('');
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  if (!draft) return <Text c="dimmed">Loading…</Text>;

  const patch = (p: Partial<ConfigRow>) => setDraft({ ...draft, ...p });

  return (
    <Stack gap="md">
      <Alert icon={<IconInfoCircle size={14} />} color="blue" variant="light">
        These values drive the copy on the public /pricing page: promo code, annual bonus %, hero text, and
        the founder-promo banner. Per-tier pricing lives under the Plans tab.
      </Alert>

      <Title order={5}>Hero</Title>
      <Group grow>
        <TextInput
          label="Hero eyebrow"
          value={draft.heroEyebrow}
          onChange={(e) => patch({ heroEyebrow: e.currentTarget.value })}
        />
        <TextInput
          label="Hero title"
          value={draft.heroTitle}
          onChange={(e) => patch({ heroTitle: e.currentTarget.value })}
        />
      </Group>
      <TextInput
        label="Hero subtitle"
        value={draft.heroSubtitle}
        onChange={(e) => patch({ heroSubtitle: e.currentTarget.value })}
      />

      <Title order={5}>Pricing messaging</Title>
      <Group grow>
        <TextInput
          label="Legacy promo code"
          description="Retained for compatibility; Checkout applies beta pricing automatically"
          value={draft.promoCode}
          onChange={(e) => patch({ promoCode: e.currentTarget.value })}
        />
        <NumberInput
          label="Annual bonus %"
          description="Extra turns/credits on annual plans"
          min={0}
          max={100}
          value={draft.annualBonusPct}
          onChange={(v) => patch({ annualBonusPct: Number(v) })}
        />
      </Group>
      <Group grow>
        <TextInput
          label="Monthly savings label"
          description="e.g. 'Save 25%'"
          value={draft.monthlySavingsLabel}
          onChange={(e) => patch({ monthlySavingsLabel: e.currentTarget.value })}
        />
        <TextInput
          label="Annual discount copy"
          description="Subtitle beside the annual/monthly toggle"
          value={draft.annualDiscountCopy}
          onChange={(e) => patch({ annualDiscountCopy: e.currentTarget.value })}
        />
      </Group>
      <TextInput
        label="Pricing banner title"
        value={draft.founderBannerTitle}
        onChange={(e) => patch({ founderBannerTitle: e.currentTarget.value })}
      />
      <Textarea
        label="Pricing banner copy"
        minRows={2}
        value={draft.founderBannerCopy}
        onChange={(e) => patch({ founderBannerCopy: e.currentTarget.value })}
      />

      <TextInput
        label="Reason (audit-logged)"
        placeholder="why are you changing this?"
        value={reason}
        onChange={(e) => setReason(e.currentTarget.value)}
        required
      />
      <Group justify="flex-end">
        <Button
          leftSection={<IconCheck size={14} />}
          onClick={handleSave}
          loading={saving}
          disabled={!isDirty || !reason.trim()}
        >
          Save config
        </Button>
      </Group>
    </Stack>
  );
}
