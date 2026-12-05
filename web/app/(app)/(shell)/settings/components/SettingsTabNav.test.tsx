// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', {
      value: ResizeObserverStub,
      writable: true,
      configurable: true,
    });
  }
});

// Real anchors, minus the jsdom "navigation is not implemented" noise that a
// genuine href click produces. The component's own onClick still fires.
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  }) => (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}));

import { SettingsTabNav } from './SettingsTabNav';
import enMessages from '@/i18n/messages/en.json';
import deMessages from '@/i18n/messages/de.json';

function renderNav(
  props: Partial<React.ComponentProps<typeof SettingsTabNav>> = {},
  { locale = 'en', messages = enMessages }: { locale?: string; messages?: unknown } = {},
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages as never}>
      <MantineProvider>
        <SettingsTabNav activeTab="profile" {...props} />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

const tabs = enMessages.settings.tabs as Record<string, { title: string; description: string }>;

describe('SettingsTabNav', () => {
  it('renders as a labelled navigation landmark so the sub-menu is reachable by role', () => {
    renderNav();
    expect(screen.getByRole('navigation', { name: enMessages.common.settings })).toBeInTheDocument();
  });

  it('links every tab to its own settings route', () => {
    renderNav();
    const nav = screen.getByRole('navigation');
    const links = within(nav).getAllByRole('link');

    // The affiliate-gated referrals tab is env-dependent; every other tab ships.
    expect(links.length).toBeGreaterThanOrEqual(14);

    for (const value of ['profile', 'development', 'billing', 'security', 'usage', 'api-keys', 'domains', 'legal']) {
      const link = links.find((a) => a.getAttribute('href') === `/settings/${value}`);
      expect(link, `no link for ${value}`).toBeDefined();
      expect(link).toHaveTextContent(tabs[value]!.title);
    }
  });

  it('marks exactly one tab as the current page', () => {
    renderNav({ activeTab: 'domains' });
    const current = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');

    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('href', '/settings/domains');
  });

  it('keeps each tab description reachable as the row tooltip', () => {
    // The card grid this replaced showed descriptions inline. In a 240px rail
    // they move to the title attribute rather than disappearing.
    renderNav();
    const billing = screen
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/settings/billing');

    expect(billing).toHaveAttribute('title', tabs.billing!.description);
  });

  it('renders the section heading by default and suppresses it for the drawer', () => {
    const { unmount } = renderNav();
    expect(screen.getByText(enMessages.common.settings)).toBeInTheDocument();
    unmount();

    // Inside the mobile Drawer the heading would duplicate the drawer title.
    renderNav({ showHeading: false });
    expect(screen.queryByText(enMessages.common.settings)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(14);
  });

  it('notifies the caller on navigation so the mobile drawer can close', async () => {
    const onNavigate = vi.fn();
    renderNav({ onNavigate });

    const security = screen
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/settings/security')!;
    await userEvent.click(security);

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it('takes its labels from the active locale rather than hardcoded English', () => {
    renderNav({}, { locale: 'de', messages: deMessages });
    const nav = screen.getByRole('navigation', { name: deMessages.common.settings });
    const billing = within(nav)
      .getAllByRole('link')
      .find((link) => link.getAttribute('href') === '/settings/billing')!;

    expect(billing).toHaveTextContent(deMessages.settings.tabs.billing.title);
    expect(billing).toHaveAttribute('title', deMessages.settings.tabs.billing.description);
  });
});
