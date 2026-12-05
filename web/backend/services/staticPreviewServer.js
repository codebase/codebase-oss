#!/usr/bin/env node
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { resolveStaticRequestPath } from './staticPreviewPaths.js';
import { createLiveReloadHub, injectLiveReloadScript, isHtmlContentType } from './staticPreviewLiveReload.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const rootIdx = args.indexOf('--root');
const port = portIdx >= 0 ? parseInt(args[portIdx + 1], 10) : 3000;
const root = resolve(rootIdx >= 0 ? args[rootIdx + 1] : '.');
// --watch: a build preview. The served tree changes underneath the page while
// the agent writes it, so HTML gets a reload client and /__reload streams the
// change events. Without the flag the server is a plain file server.
const liveReload = args.includes('--watch')
  ? createLiveReloadHub({ root, log: (message) => process.stderr.write(`${message}\n`) })
  : null;

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end('Method Not Allowed');
  }
  if (liveReload?.handle(req, res)) return undefined;

  const url = req.url || '/';
  const filePath = await resolveStaticRequestPath(root, url);

  if (!filePath) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('Not Found');
  }

  try {
    let data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    if (liveReload && isHtmlContentType(contentType)) {
      data = Buffer.from(injectLiveReloadScript(data.toString('utf8')), 'utf8');
    }
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': data.length,
      'cache-control': 'no-store, max-age=0',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  } catch {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('Internal Server Error');
  }
});

// Preview servers are children of the backend process. A hard PM2 restart can
// skip the backend's async shutdown hook and re-parent these children to init,
// leaving unreachable listeners behind until the next host reboot. Exit when
// our original owner disappears so ports and memory recover automatically.
const ownerPid = process.ppid;
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  liveReload?.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1_000).unref();
}

const ownerWatchdog = setInterval(() => {
  try {
    if (process.ppid !== ownerPid || process.ppid === 1) return shutdown();
    process.kill(ownerPid, 0);
  } catch {
    shutdown();
  }
}, 5_000);
ownerWatchdog.unref();

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

// Loopback only: the platform's preview proxy is the sole client
// (routes/projects.js connects to 127.0.0.1). Every interface would expose
// the project's files to anything that can reach the host's ports.
server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Static preview server listening on port ${port} serving ${root}\n`);
});
