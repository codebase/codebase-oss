// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ProgressOrb } from './ProgressOrb';

describe('ProgressOrb', () => {
  it('does not present elapsed time as a completion percentage', () => {
    render(<ProgressOrb buildStartedAt={Date.now() - 5 * 60_000} buildAlive />);
    expect(screen.getByText('Building')).toBeTruthy();
    expect(screen.queryByText('%')).toBeNull();
  });

  it('shows a real completed task ratio when available', () => {
    render(<ProgressOrb progressLabel="1/3" />);
    expect(screen.getByText('1/3')).toBeTruthy();
  });
});
