import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import {
  createTable,
  normalizeTrailbaseControlStatus,
  planNeedsBackend,
  queryRows,
  resolveTrailbaseConfig,
  seedRows,
  validateTrailbaseAppId,
} from '../lib/trailbaseOrchestrator.js';

describe('trailbaseOrchestrator tool-facing validation', () => {
  it('does not provision a backend for browser-only persistence plans', () => {
    expect(planNeedsBackend('# Backend Requirements\nNone — frontend only.')).toBe(false);
    expect(planNeedsBackend('# Backend Requirements\n- Persist tickets in localStorage across reloads.')).toBe(false);
    expect(planNeedsBackend('# Backend Requirements\n- localStorage cache\n- User authentication and shared data')).toBe(true);
    expect(planNeedsBackend('# Backend Requirements\n- CRUD collections: tickets, users')).toBe(true);
  });

  it('defaults local development to the Docker sidecar profile', () => {
    const config = resolveTrailbaseConfig({
      NODE_ENV: 'development',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    });

    expect(config.environment).toBe('local');
    expect(config.mode).toBe('single');
    expect(config.controlBaseUrl).toBe('http://127.0.0.1:4000');
    expect(config.publicAppUrl('p1')).toBe('http://localhost:4000');
  });

  it('points local Docker development at the single TrailBase sidecar', () => {
    const config = resolveTrailbaseConfig({
      NODE_ENV: 'development',
      TRAILBASE_ENV: 'local',
      TRAILBASE_MODE: 'single',
      TRAILBASE_CONTROL_PORT: 4000,
      TRAILBASE_CONTROL_BASE_URL: 'http://127.0.0.1:4000/',
      TRAILBASE_PUBLIC_BASE_URL: 'http://localhost:4000/',
    });

    expect(config.mode).toBe('single');
    expect(config.environment).toBe('local');
    expect(config.internalAppUrl('p1')).toBe('http://127.0.0.1:4000');
    expect(config.publicAppUrl('p1')).toBe('http://localhost:4000');
    expect(config.healthUrl('p1')).toBe('http://127.0.0.1:4000/api/healthcheck');
  });

  it('derives deployed TrailBase public URLs from the environment app URL', () => {
    const dev = resolveTrailbaseConfig({
      NODE_ENV: 'production',
      TRAILBASE_ENV: 'dev',
      NEXT_PUBLIC_APP_URL: 'https://dev.codebase.design',
    });
    const prod = resolveTrailbaseConfig({
      NODE_ENV: 'production',
      TRAILBASE_ENV: 'production',
      NEXT_PUBLIC_APP_URL: 'https://codebase.design',
    });

    expect(dev.environment).toBe('dev');
    expect(dev.controlBaseUrl).toBe('http://trailbase-dev:9000');
    expect(dev.publicAppUrl('p1')).toBe('https://dev.codebase.design/app-api/p1');
    expect(prod.environment).toBe('production');
    expect(prod.controlBaseUrl).toBe('http://trailbase-prod:9000');
    expect(prod.publicAppUrl('p1')).toBe('https://codebase.design/app-api/p1');
  });

  it('uses an explicit production host for the control plane', () => {
    const config = resolveTrailbaseConfig({
      NODE_ENV: 'production',
      TRAILBASE_ENV: 'production',
      TRAILBASE_HOST: '10.0.0.204',
      TRAILBASE_CONTROL_PORT: 9000,
      TRAILBASE_PUBLIC_BASE_URL: 'https://codebase.design/app-api',
    });

    expect(config.controlBaseUrl).toBe('http://10.0.0.204:9000');
    expect(config.internalAppUrl('p1')).toBe('http://10.0.0.204:9000/proxy/p1');
    expect(config.publicAppUrl('p1')).toBe('https://codebase.design/app-api/p1');
    expect(config.healthUrl('p1', { host: '10.0.0.204', port: 9497 }))
      .toBe('http://10.0.0.204:9000/proxy/p1/api/healthcheck');
  });

  it('accepts deployed app IDs and rejects control-plane path traversal', () => {
    expect(validateTrailbaseAppId('48c20d68')).toBe('48c20d68');
    expect(validateTrailbaseAppId('project_123-test')).toBe('project_123-test');
    expect(() => validateTrailbaseAppId('../invalid')).toThrow('Invalid TrailBase app ID');
    expect(() => validateTrailbaseAppId('app/child')).toThrow('Invalid TrailBase app ID');
    expect(() => validateTrailbaseAppId('')).toThrow('Invalid TrailBase app ID');
  });

  it('normalizes durable control mappings used to rebuild disposable Redis state', () => {
    expect(normalizeTrailbaseControlStatus({
      instances: 2,
      apps: [
        { appId: '48c20d68', port: 9100, uptime: 12_000 },
        { appId: 'project_123-test', port: 9999, uptime: 500 },
      ],
    })).toEqual({
      apps: [
        { appId: '48c20d68', port: 9100, uptime: 12_000 },
        { appId: 'project_123-test', port: 9999, uptime: 500 },
      ],
    });
  });

  it('rejects unsafe, duplicate, and out-of-range control mappings', () => {
    expect(() => normalizeTrailbaseControlStatus({
      apps: [{ appId: '../invalid', port: 9100 }],
    })).toThrow('Invalid TrailBase app ID');
    expect(() => normalizeTrailbaseControlStatus({
      apps: [
        { appId: 'app1', port: 9100 },
        { appId: 'app2', port: 9100 },
      ],
    })).toThrow('Duplicate TrailBase control mapping');
    expect(() => normalizeTrailbaseControlStatus({
      apps: [{ appId: 'app1', port: 10_000 }],
    })).toThrow('Invalid TrailBase control port');
  });

  it('rejects unsafe table names before making proxied requests', async () => {
    await expect(seedRows({
      appId: 'p1',
      table: '../api/_admin/table',
      rows: [{ title: 'A' }],
    })).rejects.toThrow('Invalid table name');
  });

  it('rejects unsafe filter and order columns before querying', async () => {
    await expect(queryRows({
      appId: 'p1',
      table: 'todos',
      filter: { 'done][]=1&limit': 1 },
    })).rejects.toThrow('Invalid filter column');

    await expect(queryRows({
      appId: 'p1',
      table: 'todos',
      order: '-created;drop',
    })).rejects.toThrow('Invalid order column');
  });

  it('rejects reserved and unsupported columns before admin-token minting', async () => {
    await expect(createTable({
      appId: 'p1',
      name: 'todos',
      columns: [{ name: 'id', type: 'text' }],
      read: 'public',
      write: 'public',
    })).rejects.toThrow('reserved');

    await expect(createTable({
      appId: 'p1',
      name: 'todos',
      columns: [{ name: 'metadata', type: 'json' }],
      read: 'public',
      write: 'public',
    })).rejects.toThrow('Unsupported column type');
  });
});
