// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pushMocks = vi.hoisted(() => ({
  getPushConfig: vi.fn(),
  setBuildNotifyPref: vi.fn(),
}));
const showNotification = vi.hoisted(() => vi.fn());

vi.mock('@/lib/push', () => pushMocks);
vi.mock('@mantine/notifications', () => ({
  notifications: { show: showNotification },
}));
vi.mock('./SettingsSaveStatus', () => ({
  SettingsSaveStatus: () => null,
}));

import { NotificationPreferencesPanel, type NotificationPreferencesState } from './NotificationPreferencesPanel';

const prefs: NotificationPreferencesState = {
  notifyDeploySuccess: true,
  notifyDeployFailure: true,
  notifyDomainStatus: true,
  notifyInvoiceFailures: true,
  notifySecurityAlerts: true,
  notifyIncidentEmails: true,
};

function renderPanel() {
  return render(
    <MantineProvider>
      <NotificationPreferencesPanel
        prefs={prefs}
        onToggle={vi.fn()}
        saveState="idle"
        disabled={false}
        isDark={false}
        shellBorder="#ddd"
        mutedSurface="#fff"
      />
    </MantineProvider>,
  );
}

describe('build-complete notification preference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushMocks.getPushConfig.mockResolvedValue({ notifyBuildComplete: false });
  });

  it('keeps the new state after persistence succeeds', async () => {
    pushMocks.setBuildNotifyPref.mockResolvedValue(true);
    renderPanel();
    const toggle = screen.getByRole('switch', { name: 'Notify me when builds finish' });

    fireEvent.click(toggle);

    await waitFor(() => expect(toggle).toBeChecked());
    expect(pushMocks.setBuildNotifyPref).toHaveBeenCalledWith(true);
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('restores the previous state and reports a failed save', async () => {
    pushMocks.setBuildNotifyPref.mockResolvedValue(false);
    renderPanel();
    const toggle = screen.getByRole('switch', { name: 'Notify me when builds finish' });

    fireEvent.click(toggle);

    await waitFor(() => expect(showNotification).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Notification preference not saved',
      color: 'red',
    })));
    expect(toggle).not.toBeChecked();
  });
});
