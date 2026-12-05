// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/i18n/messages/en.json';
import { Footer } from './Footer';

function renderFooter() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider>
        <Footer />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('Footer', () => {
  it('includes the launch-critical footer links from the public website bead', () => {
    renderFooter();

    expect(screen.getByRole('img', { name: 'Codebase' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Workspace' }).getAttribute('href')).toBe('/workspace');
    expect(screen.getByRole('link', { name: 'Documentation' }).getAttribute('href')).toBe('/docs');
    expect(screen.getByRole('link', { name: 'Pricing' }).getAttribute('href')).toBe('/pricing');
    expect(screen.getByRole('link', { name: 'Gallery' }).getAttribute('href')).toBe('/gallery');
    expect(screen.getByRole('link', { name: 'Downloads' }).getAttribute('href')).toBe('/downloads');
    expect(screen.getByRole('link', { name: 'Referrals' }).getAttribute('href')).toBe('/referrals');
    expect(screen.getByRole('link', { name: 'Agents' }).getAttribute('href')).toBe('/agents');
    expect(screen.getAllByRole('link', { name: 'GitHub' }))
      .toHaveLength(2);
    for (const link of screen.getAllByRole('link', { name: 'GitHub' })) {
      expect(link.getAttribute('href')).toBe('https://github.com/codebase/codebase-cli');
    }
    expect(screen.getByRole('link', { name: 'Terms of Service' }).getAttribute('href')).toBe('/terms');
    expect(screen.getByRole('link', { name: 'Privacy Policy' }).getAttribute('href')).toBe('/privacy');
    expect(screen.getByRole('link', { name: 'Data Processing Addendum' }).getAttribute('href')).toBe('/dpa');
    expect(screen.getByRole('link', { name: 'Security' }).getAttribute('href')).toBe('/security');
    expect(screen.getByRole('link', { name: 'contact@codebase.design' }).getAttribute('href')).toBe(
      'mailto:contact@codebase.design',
    );
  });
});
