// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QualityNotesCard } from './QualityNotesCard';
import type { QualityNote, QualityNotes } from '../types';

const note = (id: string, title: string, confidence: 'high' | 'low' = 'high'): QualityNote => ({
  id, code: `browser-${id}`, confidence, title, evidence: `<span> at /${id}`, fixHint: 'internal hint',
});

const notes: QualityNotes = {
  version: 1,
  headline: 'Your app is ready',
  primary: [note('a', 'A link doesn\'t lead anywhere'), note('b', 'Two images have no description'), note('c', 'Some text is hard to read')],
  more: [note('d', 'A button has no label', 'low'), note('e', 'The page title is generic', 'low')],
};

function renderCard(overrides: Partial<Parameters<typeof QualityNotesCard>[0]> = {}) {
  const onFix = vi.fn();
  const onDismiss = vi.fn();
  render(
    <MantineProvider>
      <QualityNotesCard notes={notes} isDark isGenerating={false} onFix={onFix} onDismiss={onDismiss} {...overrides} />
    </MantineProvider>,
  );
  return { onFix, onDismiss };
}

describe('QualityNotesCard (launch T1.3)', () => {
  it('leads with success and shows at most three primary notes in product language', () => {
    renderCard();
    expect(screen.getByText('Your app is ready')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(/link doesn't lead anywhere/)).toBeInTheDocument();
    // Gate codes, evidence and fix hints are telemetry/prompt material, not UI.
    expect(screen.queryByText(/browser-/)).not.toBeInTheDocument();
    expect(screen.queryByText(/internal hint/)).not.toBeInTheDocument();
    expect(screen.queryByText(/<span>/)).not.toBeInTheDocument();
  });

  it('reveals the rest on demand', () => {
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: /2 more/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText(/button has no label/)).toBeInTheDocument();
  });

  it('fixes every note only when the user asks, and dismisses cleanly', () => {
    const { onFix, onDismiss } = renderCard();
    fireEvent.click(screen.getByRole('button', { name: /fix with ai/i }));
    expect(onFix).toHaveBeenCalledWith(['a', 'b', 'c', 'd', 'e']);
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('will not start a follow-up while a build is running', () => {
    renderCard({ isGenerating: true });
    expect(screen.getByRole('button', { name: /fix with ai/i })).toBeDisabled();
  });

  it('renders nothing when there is nothing left to say', () => {
    const { container } = render(
      <MantineProvider>
        <QualityNotesCard notes={{ ...notes, primary: [], more: [] }} isDark isGenerating={false} onFix={vi.fn()} onDismiss={vi.fn()} />
      </MantineProvider>,
    );
    expect(container.querySelector('[data-testid="quality-notes-card"]')).toBeNull();
  });
});
