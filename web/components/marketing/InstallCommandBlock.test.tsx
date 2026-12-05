// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it } from 'vitest';
import { InstallCommandBlock } from './InstallCommandBlock';

function renderBlock(compact = false) {
  return render(
    <MantineProvider>
      <InstallCommandBlock
        command="curl -fsSL https://codebase.design/install.sh | sh"
        compact={compact}
        label="macOS / Linux"
      />
    </MantineProvider>,
  );
}

describe('InstallCommandBlock', () => {
  it('surfaces the install command with an explicit copy control', () => {
    renderBlock();

    expect(screen.getByText('macOS / Linux')).toBeTruthy();
    expect(screen.getByText('curl -fsSL https://codebase.design/install.sh | sh')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy macOS / Linux command' })).toBeTruthy();
  });

  it('can use a consistent centered install width', () => {
    renderBlock(true);

    const block = document.querySelector('[data-install-command]') as HTMLElement;
    expect(block.dataset.compact).toBe('true');
    expect(block.style.width).toBe('100%');
    expect(block.style.maxWidth).toBe('500px');
    expect(document.querySelector('[class*="compactCopyControl"]')).toBeTruthy();
  });
});
