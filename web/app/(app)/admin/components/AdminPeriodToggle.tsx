'use client';

import { SegmentedControl } from '@mantine/core';

export type AdminPeriod = 'day' | 'week' | 'month' | 'year';

const DATA = [
  { value: 'day', label: 'D' },
  { value: 'week', label: 'W' },
  { value: 'month', label: 'M' },
  { value: 'year', label: 'Y' },
] as const;

export function AdminPeriodToggle({
  value,
  onChange,
  disabled,
}: {
  value: AdminPeriod;
  onChange: (v: AdminPeriod) => void;
  disabled?: boolean;
}) {
  return (
    <SegmentedControl
      size="xs"
      value={value}
      onChange={(v) => onChange(v as AdminPeriod)}
      data={DATA as unknown as Array<{ value: string; label: string }>}
      disabled={disabled}
    />
  );
}

export function formatDollars(microdollars: number): string {
  const dollars = microdollars / 1_000_000;
  if (Math.abs(dollars) >= 1_000_000) return `$${(dollars / 1_000_000).toFixed(2)}M`;
  if (Math.abs(dollars) >= 1_000) return `$${(dollars / 1_000).toFixed(1)}k`;
  return `$${dollars.toFixed(2)}`;
}

export function formatCents(cents: number): string {
  return formatDollars(cents * 10_000);
}

export function formatPct(pct: number, digits = 1): string {
  return `${(pct * 100).toFixed(digits)}%`;
}
