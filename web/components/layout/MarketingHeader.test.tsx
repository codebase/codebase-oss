// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/i18n/messages/en.json';
import { MarketingHeader } from './MarketingHeader';

const session = vi.hoisted(() => ({ status: 'unauthenticated' as string }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: session.status }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('./UserMenu', () => ({ UserMenu: () => null }));

function renderHeader() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider>
        <MarketingHeader />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('MarketingHeader', () => {
  it('shows desktop marketing navigation links for launch-critical public routes', () => {
    renderHeader();

    expect(screen.getByRole('link', { name: 'Pricing' }).getAttribute('href')).toBe('/pricing');
    expect(screen.getAllByRole('link', { name: 'Agents' }).map((link) => link.getAttribute('href'))).toContain('/agents');
    expect(screen.getAllByRole('link', { name: 'Models' }).map((link) => link.getAttribute('href'))).toContain('/models');
    expect(screen.getByRole('link', { name: 'Gallery' }).getAttribute('href')).toBe('/gallery');
    expect(screen.getByRole('link', { name: 'Downloads' }).getAttribute('href')).toBe('/downloads');
    expect(screen.getByRole('link', { name: 'Documentation' }).getAttribute('href')).toBe('/docs');
  });

  it('opens a fresh workspace for visitors and the project list for members', () => {
    session.status = 'unauthenticated';
    const first = renderHeader();
    expect(screen.getByRole('link', { name: 'Open app' }).getAttribute('href')).toBe('/workspace');
    first.unmount();

    session.status = 'authenticated';
    renderHeader();
    expect(screen.getByRole('link', { name: 'Open app' }).getAttribute('href')).toBe('/projects');
  });
});
