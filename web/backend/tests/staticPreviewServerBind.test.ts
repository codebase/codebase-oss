/**
 * The static preview server runs on the host and is reached only through the
 * platform's loopback proxy, so it must not listen on every interface.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../services/staticPreviewServer.js', import.meta.url));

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

const externalAddress = Object.values(os.networkInterfaces())
  .flat()
  .find((iface) => iface && iface.family === 'IPv4' && !iface.internal)?.address;

let proc: ChildProcess;
let port: number;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'static-bind-'));
  await writeFile(path.join(root, 'index.html'), '<p>hi</p>');
  port = await freePort();
  proc = spawn(process.execPath, [script, '--port', String(port), '--root', root], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    proc.stdout!.on('data', (d) => { if (String(d).includes('listening')) resolve(); });
    proc.once('exit', (code) => reject(new Error(`exited ${code}`)));
  });
});

afterAll(async () => {
  proc?.kill('SIGTERM');
  await rm(root, { recursive: true, force: true });
});

describe('static preview server bind address', () => {
  it('is reachable on loopback, where the preview proxy connects', async () => {
    expect(await canConnect('127.0.0.1', port)).toBe(true);
  });

  it.skipIf(!externalAddress)('is not reachable on an external interface', async () => {
    expect(await canConnect(externalAddress!, port)).toBe(false);
  });
});
