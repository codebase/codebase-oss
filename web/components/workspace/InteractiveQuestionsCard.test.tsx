// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import type React from 'react';
import { InteractiveQuestionsCard } from './InteractiveQuestionsCard';

function renderCard(ui: React.ReactNode) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('InteractiveQuestionsCard', () => {
  it('treats video category questions as multi-select even when typed as select', () => {
    const onSubmit = vi.fn();
    renderCard(
      <InteractiveQuestionsCard
        context="Question 3"
        questions={[
          {
            id: 'q3',
            question: 'Which video categories should be supported for the revenue estimator?',
            type: 'select',
            allowMultiple: false,
            required: true,
            options: [
              { id: 'beauty', label: 'Beauty' },
              { id: 'tech', label: 'Tech' },
              { id: 'fashion', label: 'Fashion' },
            ],
          },
        ]}
        onSubmit={onSubmit}
        isDark={false}
      />,
    );

    const beautyOption = screen.getByText('Beauty').closest('[role="checkbox"]');
    const techOption = screen.getByText('Tech').closest('[role="checkbox"]');
    expect(beautyOption).not.toBeNull();
    expect(techOption).not.toBeNull();

    fireEvent.click(beautyOption!);
    fireEvent.click(techOption!);
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    expect(onSubmit).toHaveBeenCalledWith({ q3: ['beauty', 'tech'] });
  });

  it('shows a Back action when a previous adaptive answer can be edited', () => {
    const onBack = vi.fn();
    renderCard(
      <InteractiveQuestionsCard
        context="Question 2"
        questions={[
          {
            id: 'q2',
            question: 'Which sections should be included?',
            allowMultiple: true,
            required: true,
            options: [{ id: 'analytics', label: 'Analytics' }],
          },
        ]}
        onSubmit={vi.fn()}
        isDark={false}
        canGoBack
        onBack={onBack}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('preserves current multiselect choices when skipping to the build', () => {
    const onSkip = vi.fn();
    renderCard(
      <InteractiveQuestionsCard
        context="Question 2"
        questions={[{
          id: 'q2',
          question: 'Which KPIs should appear?',
          type: 'multiselect',
          allowMultiple: true,
          required: true,
          options: [
            { id: 'deliveries', label: 'Deliveries' },
            { id: 'drivers', label: 'Drivers' },
          ],
        }]}
        onSubmit={vi.fn()}
        isDark={false}
        canFinish
        onSkip={onSkip}
      />,
    );

    fireEvent.click(screen.getByText('Deliveries').closest('[role="checkbox"]')!);
    fireEvent.click(screen.getByText('Drivers').closest('[role="checkbox"]')!);
    fireEvent.click(screen.getByRole('button', { name: /skip to build/i }));

    expect(onSkip).toHaveBeenCalledWith({ q2: ['deliveries', 'drivers'] });
  });
});
