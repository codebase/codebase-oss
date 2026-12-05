/**
 * Server-side preview readiness probe.
 *
 * The workspace needs to know when a project's dev server answers before it
 * mounts the preview iframe. A private preview on its own origin refuses a
 * browser probe that carries no access cookie, so the platform checks the
 * dev server over loopback instead and reports only a yes/no to the owner.
 */
import http from 'http';

const ROUTE_FALLBACK_BODY = /Cannot GET\s+\//i;
const GATEWAY_BODY = /(?:404\s*Not\s*Found|502\s*Bad\s*Gateway|503\s*Service\s*Unavailable|ECONNREFUSED)/i;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_PATH_LENGTH = 512;
const SAFE_SEGMENT = /^[A-Za-z0-9._~@+-]+$/;

/**
 * Normalise the optional in-preview path the client asks about. Returns the
 * relative path ('' for the preview root) or null when it could step outside
 * the preview or smuggle a query.
 */
export function readinessProbePath(raw) {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string' || raw.length > MAX_PATH_LENGTH) return null;
  const segments = raw.replace(/^\/+/, '').split('/');
  if (segments.at(-1) === '') segments.pop();
  if (!segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== '.' && segment !== '..')) return null;
  return segments.join('/');
}

/** Same verdict the browser probe used: a real app response, not a fallback. */
export function previewBodyIsUsable(statusCode, body) {
  if (!statusCode || statusCode >= 400) return false;
  return !ROUTE_FALLBACK_BODY.test(body) && !GATEWAY_BODY.test(body);
}

/**
 * GET the dev server on loopback. Resolves true only for a usable response;
 * connection errors, timeouts and error pages all resolve false.
 */
export function probePreviewServer({ port, targetPath, timeoutMs = 8_000, request = http.request }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        path: targetPath,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, accept: '*/*' },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          if (size >= MAX_BODY_BYTES) return;
          size += chunk.length;
          chunks.push(chunk);
        });
        res.on('end', () => finish(previewBodyIsUsable(res.statusCode, Buffer.concat(chunks).toString('utf8'))));
        res.on('error', () => finish(false));
      },
    );
    req.on('error', () => finish(false));
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Preview readiness probe timed out'));
      finish(false);
    });
    req.end();
  });
}
