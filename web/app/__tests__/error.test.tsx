// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
}));

import ErrorBoundary from '../error';

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('ErrorBoundary page', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('renders the branded headline and primary actions', () => {
    const reset = vi.fn();
    renderWithMantine(<ErrorBoundary error={new Error('boom')} reset={reset} />);
    expect(screen.getByText(/something went wrong/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /go home/i }).getAttribute('href')).toBe('/');
  });

  it('invokes reset() when the Try Again button is clicked', () => {
    const reset = vi.fn();
    renderWithMantine(<ErrorBoundary error={new Error('boom')} reset={reset} />);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('automatically reloads stale Next chunk failures once and keeps the manual reload action', () => {
    const reset = vi.fn();
    const replace = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, href: 'https://codebase.design/workspace/project-1', replace },
      writable: true,
    });
    const err = Object.assign(new Error('Loading chunk app-pages failed.'), { name: 'ChunkLoadError' });
    renderWithMantine(<ErrorBoundary error={err} reset={reset} />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0]?.[0]).toMatch(
      /^https:\/\/codebase\.design\/workspace\/project-1\?__codebase_reload=\d+$/,
    );
    fireEvent.click(screen.getByRole('button', { name: /reload app/i }));
    expect(replace).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
  });

  it('renders the digest reference when provided', () => {
    const reset = vi.fn();
    const err = Object.assign(new Error('boom'), { digest: 'abc123' });
    renderWithMantine(<ErrorBoundary error={err} reset={reset} />);
    expect(screen.getByText(/ref: abc123/i)).toBeTruthy();
  });

  it('exposes Workspace and Support links', () => {
    const reset = vi.fn();
    renderWithMantine(<ErrorBoundary error={new Error('boom')} reset={reset} />);
    expect(screen.getByRole('link', { name: /^workspace$/i }).getAttribute('href')).toBe('/workspace');
    expect(screen.getByRole('link', { name: /^support$/i }).getAttribute('href')).toMatch(/^mailto:/);
  });

  it('does not contain "coming soon" copy (Q-7)', () => {
    const reset = vi.fn();
    const { container } = renderWithMantine(<ErrorBoundary error={new Error('boom')} reset={reset} />);
    expect(container.textContent?.toLowerCase()).not.toContain('coming soon');
  });
});
