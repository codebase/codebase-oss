// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { TrustBadges } from './TrustBadges';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) => {
    const labels: Record<string, string> = {
      source: 'Source included',
      sourceTooltip: 'Full source ships with every gallery project',
      sast: 'SAST clean',
      publisher: 'Verified publisher',
      scaffold: 'Known scaffold',
      sastTooltip: 'Static analysis passed',
      publisherTooltip: 'Publisher verified',
      scaffoldTooltip: `Known scaffold: ${values?.scaffold ?? ''}`,
    };
    return labels[key] ?? key;
  },
}));

function renderWithMantine(ui: React.ReactElement) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('TrustBadges (Q-48)', () => {
  it('always shows the source-included badge, even with no other signals', () => {
    renderWithMantine(<TrustBadges />);
    expect(screen.getByTestId('trust-badge-source').textContent).toMatch(/source included/i);
    expect(screen.queryByTestId('trust-badge-sast')).toBeNull();
    expect(screen.queryByTestId('trust-badge-publisher')).toBeNull();
    expect(screen.queryByTestId('trust-badge-scaffold')).toBeNull();
  });

  it('shows the SAST-clean badge when sastClean is true', () => {
    renderWithMantine(<TrustBadges sastClean />);
    expect(screen.getByTestId('trust-badge-sast').textContent).toMatch(/sast clean/i);
  });

  it('omits the SAST-clean badge when sastClean is false', () => {
    renderWithMantine(<TrustBadges sastClean={false} />);
    expect(screen.queryByTestId('trust-badge-sast')).toBeNull();
  });

  it('shows the publisher-verified badge only when publisherVerified is true', () => {
    const { rerender } = renderWithMantine(<TrustBadges publisherVerified />);
    expect(screen.getByTestId('trust-badge-publisher').textContent).toMatch(/verified publisher/i);

    rerender(
      <MantineProvider>
        <TrustBadges publisherVerified={false} />
      </MantineProvider>
    );
    expect(screen.queryByTestId('trust-badge-publisher')).toBeNull();
  });

  it('shows the scaffold badge when scaffoldId is set', () => {
    renderWithMantine(<TrustBadges scaffoldId="scaffold-next" />);
    expect(screen.getByTestId('trust-badge-scaffold').textContent).toMatch(/known scaffold/i);
  });

  it('renders all three badges together', () => {
    renderWithMantine(
      <TrustBadges sastClean publisherVerified scaffoldId="scaffold-react" />
    );
    expect(screen.getByTestId('trust-badge-sast')).toBeTruthy();
    expect(screen.getByTestId('trust-badge-publisher')).toBeTruthy();
    expect(screen.getByTestId('trust-badge-scaffold')).toBeTruthy();
  });
});
