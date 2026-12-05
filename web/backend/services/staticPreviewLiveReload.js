/**
 * Live reload for static-serve previews.
 *
 * Vite and Next previews show a build filling in through HMR. A static
 * scaffold (vanilla, games) is served straight from disk by
 * staticPreviewServer.js, so the customer saw the starter page until the
 * build finished. This module gives that server what HMR gives the others: a
 * watcher on the served tree, a server-sent-events endpoint the page
 * subscribes to, and a small script injected into served HTML that reloads
 * once per burst of changes. The preview proxy (routes/projects.js) pipes
 * text/event-stream responses through untouched.
 *
 * Only the static preview server loads this. Published sites (CDN) and the
 * Next/Vite dev-server previews never see the endpoint or the script.
 */
import { watch } from 'node:fs';

export const LIVE_RELOAD_PATH = '/__reload';
export const LIVE_RELOAD_DEBOUNCE_MS = 300;
// The preview proxy destroys an upstream request that is idle for 10s
// (routes/projects.js, proxyReq.setTimeout); heartbeats keep the stream open.
export const LIVE_RELOAD_HEARTBEAT_MS = 5_000;

// The page lives under /preview/<id>/ behind the proxy, so the subscription
// must keep that prefix; the proxy strips it before the request reaches us.
export const LIVE_RELOAD_SCRIPT = '<script data-codebase-live-reload>(function(){'
  + 'if(!window.EventSource)return;'
  + 'var m=location.pathname.match(/^\\/preview\\/[^/]+/);var base=m?m[0]:"";'
  + `var source=new EventSource(base+"${LIVE_RELOAD_PATH}");`
  + 'source.addEventListener("reload",function(){location.reload()})'
  + '})()</script>';

const IGNORED_SEGMENT_RE = /^(?:\..+|node_modules)$/;

export function isHtmlContentType(contentType) {
  return String(contentType || '').toLowerCase().includes('text/html');
}

/** Inject the client once, right after <head>, like the other preview scripts. */
export function injectLiveReloadScript(html) {
  const text = String(html);
  if (text.includes('data-codebase-live-reload')) return text;
  const head = text.match(/<head(\s[^>]*)?>/i);
  if (!head || head.index === undefined) return `${LIVE_RELOAD_SCRIPT}${text}`;
  const at = head.index + head[0].length;
  return text.slice(0, at) + LIVE_RELOAD_SCRIPT + text.slice(at);
}

/** VCS, editor and dependency churn is not a change the page should show. */
function isIgnoredChange(filename) {
  if (!filename) return false;
  return String(filename).split(/[\\/]/).some((segment) => IGNORED_SEGMENT_RE.test(segment));
}

/**
 * Watch `root` and tell every subscribed page to reload, once per burst.
 *
 * @param {object} opts
 * @param {string} opts.root directory being served
 * @param {number} [opts.debounceMs]
 * @param {number} [opts.heartbeatMs]
 * @param {typeof watch} [opts.watchFs] injectable for tests
 * @param {(message: string) => void} [opts.log]
 */
export function createLiveReloadHub({
  root,
  debounceMs = LIVE_RELOAD_DEBOUNCE_MS,
  heartbeatMs = LIVE_RELOAD_HEARTBEAT_MS,
  watchFs = watch,
  log = () => {},
} = {}) {
  const clients = new Set();
  let timer = null;
  let watcher = null;

  const send = (frame) => {
    for (const res of clients) {
      try {
        res.write(frame);
      } catch {
        clients.delete(res);
      }
    }
  };

  const broadcast = () => {
    timer = null;
    send(`event: reload\ndata: ${Date.now()}\n\n`);
  };

  const notify = (filename) => {
    if (isIgnoredChange(filename)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(broadcast, debounceMs);
  };

  try {
    watcher = watchFs(root, { recursive: true }, (_event, filename) => notify(filename));
  } catch (err) {
    // Recursive watching is unavailable on some platforms; watching the root
    // directory itself still reloads on top-level edits such as index.html.
    log(`live reload: recursive watch failed (${err?.message}); watching root only`);
    try {
      watcher = watchFs(root, (_event, filename) => notify(filename));
    } catch {
      watcher = null;
    }
  }
  watcher?.on?.('error', (err) => log(`live reload: watcher error (${err?.message})`));

  const heartbeat = setInterval(() => send(': ping\n\n'), heartbeatMs);
  heartbeat.unref?.();

  return {
    clients,
    notify,
    /** Serve the event stream when `req` asks for it; false for every other path. */
    handle(req, res) {
      const pathname = String(req.url || '/').split('?')[0];
      if (pathname !== LIVE_RELOAD_PATH) return false;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, max-age=0',
        connection: 'keep-alive',
      });
      res.write('retry: 1000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return true;
    },
    close() {
      clearInterval(heartbeat);
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        watcher?.close();
      } catch {
        // already closed
      }
      for (const res of clients) {
        try {
          res.end();
        } catch {
          // gone
        }
      }
      clients.clear();
    },
  };
}
