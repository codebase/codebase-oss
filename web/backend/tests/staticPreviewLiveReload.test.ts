/**
 * Static scaffolds are served from disk, so a build preview has no HMR to
 * show the app filling in. With --watch the static preview server injects a
 * reload client into HTML (only HTML) and streams change events over SSE;
 * without it the server stays a plain file server.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  LIVE_RELOAD_PATH,
  LIVE_RELOAD_SCRIPT,
  createLiveReloadHub,
  injectLiveReloadScript,
} from '../services/staticPreviewLiveReload.js';

const script = fileURLToPath(new URL('../services/staticPreviewServer.js', import.meta.url));
const PAGE = '<!doctype html><html><head><title>t</title></head><body><p>hi</p></body></html>';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await sleep(25);
  }
}

describe('injectLiveReloadScript', () => {
  it('adds the client once, right after <head>', () => {
    const once = injectLiveReloadScript(PAGE);
    expect(once).toBe(PAGE.replace('<head>', `<head>${LIVE_RELOAD_SCRIPT}`));
    expect(injectLiveReloadScript(once)).toBe(once);
  });

  it('prepends the client to a document without <head>', () => {
    expect(injectLiveReloadScript('<p>hi</p>')).toBe(`${LIVE_RELOAD_SCRIPT}<p>hi</p>`);
  });

  it('subscribes under the preview prefix the proxy strips', () => {
    expect(LIVE_RELOAD_SCRIPT).toContain('/^\\/preview\\/[^/]+/');
    expect(LIVE_RELOAD_SCRIPT).toContain(`base+"${LIVE_RELOAD_PATH}"`);
  });
});

function fakeRequest(url: string) {
  return { url, method: 'GET', on: vi.fn() } as any;
}

function fakeResponse() {
  const chunks: string[] = [];
  return {
    chunks,
    writeHead: vi.fn(),
    write(chunk: string) { chunks.push(String(chunk)); return true; },
    end: vi.fn(),
  } as any;
}

const reloads = (res: any) => res.chunks.filter((c: string) => c.startsWith('event: reload')).length;

describe('createLiveReloadHub', () => {
  let root: string;
  let hub: ReturnType<typeof createLiveReloadHub>;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'live-reload-hub-')));
    hub = createLiveReloadHub({ root, debounceMs: 60, heartbeatMs: 60_000 });
  });

  afterEach(async () => {
    hub.close();
    await rm(root, { recursive: true, force: true });
  });

  it('serves the event stream for its path only', () => {
    const res = fakeResponse();
    expect(hub.handle(fakeRequest('/index.html'), fakeResponse())).toBe(false);
    expect(hub.handle(fakeRequest(`${LIVE_RELOAD_PATH}?x=1`), res)).toBe(true);
    expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'content-type': 'text/event-stream; charset=utf-8' }));
    expect(res.chunks[0]).toBe('retry: 1000\n\n');
  });

  it('reloads subscribers once per burst of file changes on disk', async () => {
    // macOS FSEvents comes up asynchronously and, under disk load, delivers
    // its first events seconds late or not at all. Prime the watcher with a
    // probe subscriber until one reload arrives, let the debounce drain, and
    // only then measure the burst against a fresh subscriber.
    const probe = fakeResponse();
    hub.handle(fakeRequest(LIVE_RELOAD_PATH), probe);
    const primed = Date.now() + 15_000;
    while (reloads(probe) === 0) {
      if (Date.now() > primed) throw new Error('watcher never delivered an event');
      await writeFile(path.join(root, 'probe.txt'), String(Date.now()));
      await sleep(100);
    }
    hub.clients.delete(probe);
    await sleep(200);

    const res = fakeResponse();
    hub.handle(fakeRequest(LIVE_RELOAD_PATH), res);

    await writeFile(path.join(root, 'index.html'), 'a');
    await writeFile(path.join(root, 'index.html'), 'b');
    await writeFile(path.join(root, 'app.js'), 'c');

    await waitFor(() => reloads(res) >= 1, 10_000);
    await sleep(150);
    expect(reloads(res)).toBe(1);
  }, 30_000);

  it('ignores VCS and dependency churn', async () => {
    // No real watcher here: the filter is what is under test.
    const quiet = createLiveReloadHub({ root, debounceMs: 20, heartbeatMs: 60_000, watchFs: () => ({ on() {}, close() {} }) as any });
    const res = fakeResponse();
    quiet.handle(fakeRequest(LIVE_RELOAD_PATH), res);
    quiet.notify('.git/index');
    quiet.notify('node_modules/kaplay/dist/kaplay.js');
    quiet.notify('.codebase/scaffold-manifest.json');
    await sleep(80);
    expect(reloads(res)).toBe(0);

    quiet.notify('src/main.js');
    await waitFor(() => reloads(res) === 1);
    quiet.close();
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.setTimeout(1000, () => { socket.destroy(); resolve(false); });
  });
}

function get(port: number, pathname: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: pathname }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

async function startServer(root: string, extraArgs: string[]) {
  const port = await freePort();
  const proc = spawn(process.execPath, [script, '--port', String(port), '--root', root, ...extraArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    proc.stdout!.on('data', (d) => { if (String(d).includes('listening')) resolve(); });
    proc.once('exit', (code) => reject(new Error(`exited ${code}`)));
  });
  return { proc, port };
}

const externalAddress = Object.values(os.networkInterfaces())
  .flat()
  .find((iface) => iface && iface.family === 'IPv4' && !iface.internal)?.address;

describe('static preview server with --watch', () => {
  let proc: ChildProcess;
  let port: number;
  let root: string;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'static-watch-')));
    await writeFile(path.join(root, 'index.html'), PAGE);
    await writeFile(path.join(root, 'app.js'), 'console.log(1);');
    ({ proc, port } = await startServer(root, ['--watch']));
  });

  afterAll(async () => {
    proc?.kill('SIGTERM');
    await rm(root, { recursive: true, force: true });
  });

  it('injects the reload client into HTML responses only', async () => {
    const html = await get(port, '/index.html');
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.body).toContain('data-codebase-live-reload');
    expect(Number(html.headers['content-length'])).toBe(Buffer.byteLength(html.body));

    const js = await get(port, '/app.js');
    expect(js.body).toBe('console.log(1);');
    expect(js.body).not.toContain('data-codebase-live-reload');
  });

  it('streams a reload event when a served file changes', async () => {
    const received: string[] = [];
    const req = http.get({ host: '127.0.0.1', port, path: LIVE_RELOAD_PATH }, (res) => {
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      res.on('data', (chunk) => received.push(String(chunk)));
    });
    await waitFor(() => received.join('').includes('retry:'));

    await writeFile(path.join(root, 'index.html'), PAGE.replace('hi', 'hello'));

    await waitFor(() => received.join('').includes('event: reload'));
    req.destroy();
  });

  it('still listens on loopback only', async () => {
    expect(await canConnect('127.0.0.1', port)).toBe(true);
    if (externalAddress) expect(await canConnect(externalAddress, port)).toBe(false);
  });
});

describe('static preview server without --watch', () => {
  let proc: ChildProcess;
  let port: number;
  let root: string;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'static-plain-')));
    await writeFile(path.join(root, 'index.html'), PAGE);
    ({ proc, port } = await startServer(root, []));
  });

  afterAll(async () => {
    proc?.kill('SIGTERM');
    await rm(root, { recursive: true, force: true });
  });

  it('serves HTML untouched and has no reload endpoint', async () => {
    expect((await get(port, '/index.html')).body).toBe(PAGE);
    // The path falls through to the ordinary SPA document fallback.
    const reload = await get(port, LIVE_RELOAD_PATH);
    expect(reload.headers['content-type']).not.toContain('text/event-stream');
    expect(reload.body).toBe(PAGE);
  });
});
