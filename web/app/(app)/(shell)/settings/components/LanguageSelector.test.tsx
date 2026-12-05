// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// Mantine ScrollArea (used by Select, Drawer) constructs a ResizeObserver
// at mount; jsdom does not implement it. Stub locally so this test file
// runs without forcing the global setup to know about Mantine.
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

// Stub the server action so the client-side render doesn't try to write
// cookies or revalidate paths during unit tests.
vi.mock('@/i18n/actions', () => ({
  setLocaleAction: vi.fn(async () => {}),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { LanguageSelector } from './LanguageSelector';
import enMessages from '@/i18n/messages/en.json';
import frMessages from '@/i18n/messages/fr.json';

// Locales legitimately lag English — the runtime deep-merges each bundle onto
// en.json — so accept any bundle rather than demanding en's exact key set.
function renderWithProvider(locale = 'en', messages: Record<string, unknown> = enMessages) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <MantineProvider>
        <LanguageSelector />
      </MantineProvider>
    </NextIntlClientProvider>,
  );
}

describe('LanguageSelector', () => {
  it('renders inside NextIntlClientProvider without throwing the missing-context error', () => {
    // Regression guard for ref:LOC-mot1mykp-1032rh — useTranslations
    // threw `context from NextIntlClientProvider was not found` when the
    // production bundle dropped locale JSON from a dynamic-template
    // import. With statically-imported message bundles + the provider
    // wrapping the tree, the hook resolves cleanly.
    expect(() => renderWithProvider('en')).not.toThrow();
  });

  it('renders the language input with the translated aria-label', () => {
    const { container } = renderWithProvider('en');
    // Mantine renders a wrapping div + the input both with aria-label;
    // grab the actual input element by tag.
    const input = container.querySelector('input[aria-label]') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input!.getAttribute('aria-label')).toBe(enMessages.settings.language.label);
  });

  it('reflects the active locale in the input value', () => {
    const { container } = renderWithProvider('de');
    const input = container.querySelector('input[aria-label]') as HTMLInputElement | null;
    // Mantine's Select renders the option label, not the raw value.
    expect(input?.value).toBe('Deutsch');
  });

  it('uses translated labels when French messages are active', () => {
    const { container } = renderWithProvider('fr', frMessages);
    const input = container.querySelector('input[aria-label]') as HTMLInputElement | null;
    expect(input!.getAttribute('aria-label')).toBe(frMessages.settings.language.label);
    expect(input?.value).toBe('Français');
  });
});
