// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ProjectCardSkeleton } from './ProjectCardSkeleton';

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('ProjectCardSkeleton (Q-48)', () => {
  it('renders a skeleton placeholder', () => {
    renderWithMantine(<ProjectCardSkeleton />);
    expect(screen.getByTestId('project-card-skeleton')).toBeTruthy();
  });

  it('contains at least one Mantine Skeleton element', () => {
    const { container } = renderWithMantine(<ProjectCardSkeleton />);
    // Mantine Skeleton emits elements with mantine-Skeleton root class
    const skeletons = container.querySelectorAll('[class*="Skeleton"]');
    expect(skeletons.length).toBeGreaterThan(0);
  });
});
