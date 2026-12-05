import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GRANTABLE_SCOPE_OPTIONS } from './ApiKeysPanel';

const WEB_DIR = path.resolve(__dirname, '..', '..', '..', '..', '..');

describe('API key scope options', () => {
  it('never offers the privileged scopes the backend refuses to a browser session', () => {
    const route = readFileSync(path.join(WEB_DIR, 'backend', 'routes', 'v1', 'apiKeys.js'), 'utf8');
    const privileged = route.match(/const PRIVILEGED_SCOPES = new Set\(\[([^\]]*)\]\)/)?.[1];
    expect(privileged).toBeTruthy();
    const refused = [...privileged!.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(refused).toEqual(expect.arrayContaining(['admin:*', 'chat:admin']));

    const offered = GRANTABLE_SCOPE_OPTIONS.map((option) => option.value);
    for (const scope of refused) expect(offered).not.toContain(scope);
  });

  it('still offers the build, read, and publish scopes', () => {
    const offered = GRANTABLE_SCOPE_OPTIONS.map((option) => option.value);
    expect(offered).toEqual(expect.arrayContaining([
      'projects:read', 'projects:write', 'builds:read', 'builds:write', 'deploys:write', 'gallery:write',
    ]));
  });
});
