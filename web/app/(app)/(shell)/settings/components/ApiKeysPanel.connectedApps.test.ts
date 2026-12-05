import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitConnectedApps } from './ApiKeysPanel';

describe('connected apps in Settings → API keys', () => {
  it('lists OAuth-connected apps apart from owner-made keys', () => {
    const { apiKeys, connectedApps } = splitConnectedApps([
      { prefix: 'cb_live_key00001' },
      { prefix: 'cb_mcp_grant0001', connectedApp: true },
    ]);
    expect(apiKeys.map((k) => k.prefix)).toEqual(['cb_live_key00001']);
    expect(connectedApps.map((k) => k.prefix)).toEqual(['cb_mcp_grant0001']);
  });

  it('offers a spending limit and Disconnect, but no Rotate, for connected apps', () => {
    const source = readFileSync(path.join(__dirname, 'ApiKeysPanel.tsx'), 'utf8');
    const section = source.slice(source.indexOf('title="Connected apps"'));
    expect(section).toContain('openBudgetEditor(app)');
    expect(section).toContain('handleRevoke(app.prefix, app.name)');
    expect(section).toMatch(/>\s*Disconnect\s*</);
    expect(section).not.toContain('handleRotate');
  });
});
