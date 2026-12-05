'use client';

/**
 * Build-complete notify preference. Talks to the backend /push routes (authed
 * by the session cookie). Notifications are delivered by email — there's no
 * client-side subscription step.
 */
import { getBackendHttpBase } from '@/lib/backend';

export interface PushConfig {
  notifyBuildComplete?: boolean; // undefined = never decided
}

function api(path: string) {
  return `${getBackendHttpBase()}${path}`;
}

export async function getPushConfig(): Promise<PushConfig | null> {
  try {
    const res = await fetch(api('/push/config'), { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as PushConfig;
  } catch {
    return null;
  }
}

/** Persist the on/off preference (used by "don't ask again" and the settings toggle). */
export async function setBuildNotifyPref(enabled: boolean): Promise<boolean> {
  try {
    const res = await fetch(api('/push/build-pref'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
