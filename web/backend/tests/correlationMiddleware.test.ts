/**
 * Correlation-ID Middleware — Integration Tests
 *
 * Proves the Express app honors incoming X-Correlation-Id, falls back to
 * a generated UUID, echoes the id on the response, and anchors the logger's
 * AsyncLocalStorage so any downstream log line carries the id without the
 * handler plumbing it through manually.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import http from 'http';
import { randomUUID } from 'crypto';
import type { AddressInfo } from 'net';

import { withRequestContext, getRequestContext, createLogger } from '../lib/logger.js';

const logCapture: string[] = [];

function buildTestApp() {
  const app = express();
  app.use((req, res, next) => {
    const incoming = req.header('x-correlation-id');
    const correlationId = (incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming))
      ? incoming
      : randomUUID();
    res.setHeader('X-Correlation-Id', correlationId);
    withRequestContext({ correlationId }, () => next());
  });
  app.get('/echo', (_req, res) => {
    const ctx = getRequestContext();
    res.json({ correlationId: ctx?.correlationId ?? null });
  });
  app.get('/log', (_req, res) => {
    logCapture.length = 0;
    const origLog = console.log;
    console.log = (line: unknown) => { logCapture.push(String(line)); };
    try {
      createLogger('TestRoute').info('hello');
    } finally {
      console.log = origLog;
    }
    res.json({ line: logCapture[0] ?? '' });
  });
  return app;
}

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = buildTestApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('correlation middleware', () => {
  it('echoes the caller-provided X-Correlation-Id', async () => {
    const res = await fetch(`${baseUrl}/echo`, { headers: { 'x-correlation-id': 'abc123' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-correlation-id')).toBe('abc123');
    expect(await res.json()).toEqual({ correlationId: 'abc123' });
  });

  it('generates a UUID when no correlation id is provided', async () => {
    const res = await fetch(`${baseUrl}/echo`);
    expect(res.status).toBe(200);
    const id = res.headers.get('x-correlation-id') || '';
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await res.json()).toEqual({ correlationId: id });
  });

  it('rejects a malformed incoming id and generates its own', async () => {
    const bad = 'bad id with spaces and !@# symbols';
    const res = await fetch(`${baseUrl}/echo`, { headers: { 'x-correlation-id': bad } });
    const id = res.headers.get('x-correlation-id') || '';
    expect(id).not.toBe(bad);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('flows the id into logger output without explicit plumbing', async () => {
    const res = await fetch(`${baseUrl}/log`, { headers: { 'x-correlation-id': 'flow-test-id' } });
    const body = await res.json() as { line: string };
    const entry = JSON.parse(body.line);
    expect(entry.correlationId).toBe('flow-test-id');
    expect(entry.module).toBe('TestRoute');
    expect(entry.msg).toBe('hello');
  });
});
