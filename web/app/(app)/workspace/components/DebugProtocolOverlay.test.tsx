// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DebugProtocolOverlay } from './DebugProtocolOverlay';

const defaultProps = {
  opened: true,
  onClose: vi.fn(),
  currentProgressStep: 'Writing the game loop',
  isGenerating: true,
  buildFinished: false,
  buildSucceeded: false,
  isDark: true,
};

function renderOverlay(overrides = {}) {
  return render(
    <MantineProvider>
      <DebugProtocolOverlay {...defaultProps} {...overrides} />
    </MantineProvider>,
  );
}

describe('DebugProtocolOverlay', () => {
  it('opens the embedded game with live build status', () => {
    renderOverlay();

    expect(screen.getByRole('dialog', { name: 'Debug Protocol' })).toBeInTheDocument();
    expect(screen.getByText('Writing the game loop')).toBeInTheDocument();
    expect(screen.getByTitle('Debug Protocol')).toHaveAttribute(
      'src',
      '/arcade/debug-protocol/index.html?embed=1',
    );
  });

  it('closes without affecting the running build', () => {
    const onClose = vi.fn();
    renderOverlay({ onClose });

    fireEvent.click(screen.getByRole('button', { name: 'Return to build' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a ready state after a successful build', () => {
    renderOverlay({
      isGenerating: false,
      buildFinished: true,
      buildSucceeded: true,
    });

    expect(screen.getByText('Build ready')).toBeInTheDocument();
  });
});
