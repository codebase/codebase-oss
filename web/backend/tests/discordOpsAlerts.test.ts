import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { sendOpsAlert, resolveOpsAlert, _resetOpsAlertsForTests, isConfigured } from '../services/discordAlerts.js';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '' });

describe('ops alerts (launch T1.6)', () => {
  beforeEach(() => {
    _resetOpsAlertsForTests();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
    process.env.DISCORD_ALERTS_WEBHOOK_URL = 'https://discord.test/hook';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DISCORD_ALERTS_WEBHOOK_URL;
  });

  it('reads the webhook at call time, not import time', async () => {
    expect(isConfigured()).toBe(true);
    delete process.env.DISCORD_ALERTS_WEBHOOK_URL;
    expect(isConfigured()).toBe(false);
  });

  it('posts code, severity and playbook, and de-dups the same code for ten minutes', async () => {
    const first = await sendOpsAlert({ code: 'disk-high', title: 'Volume 88% full', playbook: 'run the archiver', now: 1_000 });
    const again = await sendOpsAlert({ code: 'disk-high', title: 'Volume 89% full', now: 5 * 60_000 });
    const later = await sendOpsAlert({ code: 'disk-high', title: 'Volume 90% full', now: 11 * 60_000 });
    expect(first).toEqual({ sent: true });
    expect(again).toEqual({ sent: false, reason: 'deduped' });
    expect(later).toEqual({ sent: true });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const embed = body.embeds[0];
    expect(embed.title).toMatch(/Volume 88% full/);
    expect(embed.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Code', value: '`disk-high`' }),
      expect.objectContaining({ name: 'Playbook', value: 'run the archiver' }),
    ]));
  });

  it('escalating severity on the same code pages again immediately', async () => {
    await sendOpsAlert({ code: 'disk', severity: 'warning', title: 'a', now: 1_000 });
    const escalated = await sendOpsAlert({ code: 'disk', severity: 'critical', title: 'b', now: 2_000 });
    expect(escalated).toEqual({ sent: true });
  });

  it('resolving a fired code posts a recovery and re-arms it', async () => {
    await sendOpsAlert({ code: 'queue-stalled', title: 'stalled', now: 1_000 });
    expect(await resolveOpsAlert('queue-stalled', { title: 'Queue moving again' })).toEqual({ sent: true });
    expect(await resolveOpsAlert('queue-stalled')).toEqual({ sent: false });
    expect(await sendOpsAlert({ code: 'queue-stalled', title: 'stalled', now: 2_000 })).toEqual({ sent: true });
  });

  it('is loud, not silent, when the webhook is unset', async () => {
    delete process.env.DISCORD_ALERTS_WEBHOOK_URL;
    expect(await sendOpsAlert({ code: 'x', title: 'y' })).toEqual({ sent: false, reason: 'unconfigured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
