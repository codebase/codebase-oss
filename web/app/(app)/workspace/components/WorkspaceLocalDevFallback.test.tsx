/* @vitest-environment jsdom */

import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceLocalDevFallback } from './WorkspaceLocalDevFallback';

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

describe('WorkspaceLocalDevFallback', () => {
  it('keeps the workspace prompt affordance visible while setup is incomplete', () => {
    render(
      <MantineProvider>
        <WorkspaceLocalDevFallback />
      </MantineProvider>,
    );

    const prompt = screen.getByTestId('chat-input');
    const sendButton = screen.getByTestId('send-button') as HTMLButtonElement;

    expect(screen.getByTestId('build-status').textContent).toMatch(/Local setup required/i);
    expect(prompt.getAttribute('placeholder')).toMatch(/Describe the app/i);
    expect(sendButton.disabled).toBe(true);
    expect(screen.getAllByText(/NEXT_PUBLIC_CONVEX_URL/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /Read quickstart docs/i }).getAttribute('href')).toBe('/docs/quickstart');
  });
});
