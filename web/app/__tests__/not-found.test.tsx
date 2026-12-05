// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import NotFound from '../not-found';

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('NotFound page', () => {
  it('renders the 404 hero text', () => {
    renderWithMantine(<NotFound />);
    expect(screen.getByText('404')).toBeTruthy();
    expect(screen.getByText(/this page doesn't exist/i)).toBeTruthy();
  });

  it('exposes Home + Workspace primary actions with correct hrefs', () => {
    renderWithMantine(<NotFound />);
    const home = screen.getByRole('link', { name: /go home/i });
    const workspace = screen.getByRole('link', { name: /open workspace/i });
    expect(home.getAttribute('href')).toBe('/');
    expect(workspace.getAttribute('href')).toBe('/workspace');
  });

  it('exposes gallery and support links', () => {
    renderWithMantine(<NotFound />);
    expect(screen.getByRole('link', { name: /^gallery$/i }).getAttribute('href')).toBe('/gallery');
    const support = screen.getByRole('link', { name: /^support$/i });
    expect(support.getAttribute('href')).toMatch(/^mailto:/);
  });

  it('does not contain forbidden "coming soon" copy (Q-7)', () => {
    const { container } = renderWithMantine(<NotFound />);
    expect(container.textContent?.toLowerCase()).not.toContain('coming soon');
  });
});
