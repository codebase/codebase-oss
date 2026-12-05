// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import messages from '@/i18n/messages/en.json';
import { BASE_APPS } from '@/lib/baseApps';
import { OnBase } from './OnBase';

function renderSection() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider>
        <OnBase />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('OnBase landing section', () => {
  it('shows every Base recipe from the shared catalog and links to the builder', () => {
    renderSection();
    for (const app of BASE_APPS) {
      expect(screen.getByTestId(`on-base-recipe-${app.recipe}`).textContent).toContain(app.label);
    }
    expect(screen.getByRole('link', { name: /build on base/i }).getAttribute('href')).toBe('/base-builder');
    const agentsLink = screen.getByRole('link', { name: /REST or MCP/i });
    expect(agentsLink.getAttribute('href')).toBe('/agents');
    expect(agentsLink.getAttribute('data-underline')).toBe('always');
  });

  it('describes the real flow: Sepolia preview, mainnet publish on codebase.guru, listing on Base.dev', () => {
    renderSection();
    const text = document.body.textContent || '';
    expect(text).toMatch(/Base Sepolia/);
    expect(text).toMatch(/codebase\.guru/);
    expect(text).toMatch(/Base\.dev/);
    expect(text).not.toMatch(/token|\$CODE|airdrop/i);
  });
});
