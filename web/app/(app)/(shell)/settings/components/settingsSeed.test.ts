import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readQaUserId, settingsSeedIdentity } from './settingsSeed';

const payload = (externalId: string) => ({ user: { externalId } });

describe('settingsSeedIdentity', () => {
  it('does not seed from the anonymous defaults payload', () => {
    expect(settingsSeedIdentity(payload(''), null)).toBeNull();
    expect(settingsSeedIdentity(undefined, null)).toBeNull();
    expect(settingsSeedIdentity(null, null)).toBeNull();
  });

  it('seeds once when the authenticated payload arrives', () => {
    expect(settingsSeedIdentity(payload('user-1'), null)).toBe('user-1');
  });

  it('does not reseed (and wipe edits) when the same user payload changes', () => {
    expect(settingsSeedIdentity(payload('user-1'), 'user-1')).toBeNull();
  });

  it('reseeds when a different user signs in', () => {
    expect(settingsSeedIdentity(payload('user-2'), 'user-1')).toBe('user-2');
  });
});

describe('settings preference auto-save', () => {
  const client = fs.readFileSync(path.join(__dirname, 'SettingsPageClient.tsx'), 'utf8');

  it('saves only after a user edit, never for a seed', () => {
    expect(client).toMatch(/if \(!prefsEditedRef\.current \|\| isBypassSession \|\| !externalId\) return;/);
    expect(client).not.toMatch(/prefsInitialized/);
  });

  it('routes every preference control through editPrefs', () => {
    expect(client).not.toMatch(/setPrefs\(\(current\)/);
  });
});

describe('readQaUserId', () => {
  it('prefers the middleware cookie, then the URL token', () => {
    expect(readQaUserId('a=1; codebase-qa-user=jojo', null)).toBe('jojo');
    expect(readQaUserId('', 'QA_X-1337-JoJo')).toBe('jojo');
    expect(readQaUserId('', null)).toBeNull();
  });

  it('is not read from document.cookie during render (hydration mismatch)', () => {
    const client = fs.readFileSync(path.join(__dirname, 'SettingsPageClient.tsx'), 'utf8');
    expect(client).not.toMatch(/useMemo<string \| null>\(\(\) => \{\s*if \(typeof document/);
    expect(client).toMatch(/useEffect\(\(\) => \{\s*setQaUserId\(readQaUserId\(document\.cookie, urlToken\)\);/);
  });
});
