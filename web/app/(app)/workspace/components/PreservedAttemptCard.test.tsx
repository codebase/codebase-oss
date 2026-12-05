// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/i18n/messages/en.json';
import { PreservedAttemptCard } from './PreservedAttemptCard';

const attempt = {
  ref: 'attempt/1700000000000',
  commit: 'abc123',
  files: [{ status: 'M', path: 'src/App.tsx' }, { status: 'A', path: 'src/Streak.tsx' }],
  fileCount: 2,
  summary: '2 files changed',
};

function renderCard(props: Partial<Parameters<typeof PreservedAttemptCard>[0]> = {}) {
  const onShowDiff = vi.fn();
  const onKeep = vi.fn();
  render(
    <MantineProvider>
      <NextIntlClientProvider locale="en" messages={messages}>
        <PreservedAttemptCard attempt={attempt} isDark onShowDiff={onShowDiff} onKeep={onKeep} {...props} />
      </NextIntlClientProvider>
    </MantineProvider>,
  );
  return { onShowDiff, onKeep };
}

describe('PreservedAttemptCard', () => {
  it('says the working version was kept and the change was saved', () => {
    renderCard();
    expect(screen.getByText("Your change didn't pass checks, so we kept the working version")).toBeInTheDocument();
    expect(screen.getByText(/We saved what this build changed \(2 files\)/)).toBeInTheDocument();
  });

  it('offers to show the diff or keep the change', () => {
    const { onShowDiff, onKeep } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Show what changed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep my change anyway' }));
    expect(onShowDiff).toHaveBeenCalledOnce();
    expect(onKeep).toHaveBeenCalledOnce();
  });

  it('holds Keep while a build runs or the socket is down', () => {
    renderCard({ disabled: true });
    expect(screen.getByRole('button', { name: 'Keep my change anyway' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show what changed' })).toBeEnabled();
  });
});
