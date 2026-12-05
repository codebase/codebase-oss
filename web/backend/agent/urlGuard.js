/**
 * Outbound-URL guard for model-controlled fetches (audit B1).
 *
 * `web_read` accepted any http(s) URL with `redirect: 'follow'` — an
 * unauthenticated SSRF proxy into the cloud metadata endpoint, the
 * 172.30.0.0/16 control-plane network the shell guard already blocks, and
 * the backend's own loopback API, with responses cached process-globally
 * across sessions. This module gives every model-controlled fetch the same
 * discipline: protocol allowlist, hostname blocklist, DNS resolution with
 * private/link-local/loopback range rejection, and manual redirect following
 * that re-validates every hop.
 *
 * DNS rebinding: the address that passed validation is the address the
 * default transport connects to. The request's own DNS lookup is replaced by
 * one that returns the pinned, already-checked address, so a resolver that
 * answers "public" to the guard and "127.0.0.1" to the socket gets nowhere.
 */
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

const BLOCKED_HOSTNAMES = [
  /(^|\.)metadata\.google\.internal$/i,
  /(^|\.)metadata\.goog$/i,
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
];

// Every range a model-controlled fetch must never reach. net.BlockList
// compares parsed addresses, so textual variants (::ffff:7f00:1 vs
// ::ffff:127.0.0.1, the form WHATWG URL normalises to) cannot slip past, and
// IPv4 rules also match IPv4-mapped IPv6 addresses. The families live in
// separate lists because an IPv6 ::ffff:0:0/96 rule matches EVERY address
// checked as IPv4.
const BLOCKED_V4 = new net.BlockList();
const BLOCKED_V6 = new net.BlockList();
for (const [base, bits] of [
  ['0.0.0.0', 8],        // "this" network
  ['10.0.0.0', 8],       // RFC1918
  ['100.64.0.0', 10],    // CGNAT
  ['127.0.0.0', 8],      // loopback
  ['169.254.0.0', 16],   // link-local, incl. 169.254.169.254 metadata
  ['172.16.0.0', 12],    // RFC1918 (incl. the 172.30/16 control plane)
  ['192.0.0.0', 24],     // IETF protocol assignments
  ['192.0.2.0', 24],     // TEST-NET-1
  ['192.88.99.0', 24],   // 6to4 relay anycast
  ['192.168.0.0', 16],   // RFC1918
  ['198.18.0.0', 15],    // benchmarking
  ['198.51.100.0', 24],  // TEST-NET-2
  ['203.0.113.0', 24],   // TEST-NET-3
  ['224.0.0.0', 4],      // multicast
  ['240.0.0.0', 4],      // reserved + broadcast
]) {
  BLOCKED_V4.addSubnet(base, bits, 'ipv4');
}
for (const [base, bits] of [
  ['::', 96],            // unspecified, loopback, IPv4-compatible
  ['::ffff:0:0', 96],    // IPv4-mapped, both hex and dotted spellings
  ['64:ff9b::', 96],     // NAT64 — would translate to any IPv4
  ['64:ff9b:1::', 48],   // local-use NAT64
  ['100::', 64],         // discard-only
  ['2001::', 32],        // Teredo — embeds an arbitrary IPv4
  ['2001:db8::', 32],    // documentation
  ['2002::', 16],        // 6to4 — embeds an arbitrary IPv4
  ['fc00::', 7],         // unique-local
  ['fe80::', 10],        // link-local
  ['fec0::', 10],        // deprecated site-local
  ['ff00::', 8],         // multicast
]) {
  BLOCKED_V6.addSubnet(base, bits, 'ipv6');
}

export function isPrivateAddress(address) {
  // Accept URL-style brackets and drop an IPv6 zone id (fe80::1%eth0).
  const ip = String(address || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (net.isIPv4(ip)) return BLOCKED_V4.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return BLOCKED_V6.check(ip, 'ipv6');
  // Unparseable — fail closed.
  return true;
}

/**
 * Validate one URL: protocol, hostname blocklist, and every resolved address
 * public. Returns the URL plus the checked address the connection must use.
 * Throws with a model-actionable reason.
 */
export async function resolvePublicTarget(rawUrl, { lookupFn = lookup } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`invalid URL: ${String(rawUrl).slice(0, 200)}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`unsupported protocol "${url.protocol}" — only http/https are allowed`);
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  for (const pattern of BLOCKED_HOSTNAMES) {
    if (pattern.test(hostname)) {
      throw new Error(`host "${hostname}" is not reachable from the builder (internal hostname)`);
    }
  }
  const literalFamily = net.isIP(hostname);
  if (literalFamily) {
    if (isPrivateAddress(hostname)) {
      throw new Error(`address ${hostname} is in a private or reserved range and is not reachable from the builder`);
    }
    return { url, address: hostname, family: literalFamily };
  }
  let records;
  try {
    records = await lookupFn(hostname, { all: true, verbatim: true });
  } catch (err) {
    throw new Error(`could not resolve host "${hostname}": ${err?.code || err?.message || err}`);
  }
  if (!records?.length) {
    throw new Error(`could not resolve host "${hostname}"`);
  }
  for (const record of records) {
    if (isPrivateAddress(record.address)) {
      throw new Error(`host "${hostname}" resolves into a private or reserved range and is not reachable from the builder`);
    }
  }
  const [first] = records;
  return { url, address: first.address, family: first.family || net.isIP(first.address) };
}

export async function assertPublicHttpUrl(rawUrl, options = {}) {
  return (await resolvePublicTarget(rawUrl, options)).url;
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function decodedBody(res) {
  const encoding = String(res.headers['content-encoding'] || '').trim().toLowerCase();
  if (encoding === 'gzip' || encoding === 'x-gzip') return res.pipe(zlib.createGunzip());
  if (encoding === 'deflate') return res.pipe(zlib.createInflate());
  if (encoding === 'br') return res.pipe(zlib.createBrotliDecompress());
  return res;
}

/**
 * GET `url`, connecting ONLY to `address`. The socket's DNS lookup is
 * replaced with the pinned answer, so nothing re-resolves the hostname
 * between validation and connect; TLS still verifies against the hostname.
 */
export function pinnedRequest(url, { address, family, headers = {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method: 'GET',
      headers: { 'accept-encoding': 'gzip, deflate, br', ...headers },
      signal,
      agent: false,
      lookup: (_hostname, options, callback) => {
        if (options?.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      },
    }, (res) => {
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        for (const item of [].concat(value)) responseHeaders.append(name, String(item));
      }
      const status = res.statusCode || 502;
      if (NULL_BODY_STATUSES.has(status) || (status >= 300 && status < 400)) {
        res.resume();
        resolve(new Response(null, { status, statusText: res.statusMessage, headers: responseHeaders }));
        return;
      }
      responseHeaders.delete('content-encoding');
      responseHeaders.delete('content-length');
      resolve(new Response(Readable.toWeb(decodedBody(res)), {
        status,
        statusText: res.statusMessage,
        headers: responseHeaders,
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

const MAX_REDIRECTS = 5;

/**
 * Fetch with every redirect hop re-validated through assertPublicHttpUrl,
 * and the response body capped at maxBytes (a metadata/text response passes
 * content-type gates; an unbounded body is a memory hazard either way).
 */
export async function guardedFetch(rawUrl, {
  fetchFn = null,
  lookupFn = lookup,
  headers = {},
  timeoutMs = 30_000,
  maxBytes = 2_000_000,
} = {}) {
  let target = await resolvePublicTarget(rawUrl, { lookupFn });
  const controller = new AbortController();
  // One deadline for headers AND body: clearing it once headers arrived let a
  // server trickle the body forever. It is cleared only when the capped body
  // read finishes, or on any early exit below. unref'd so an unread body
  // never holds the process open.
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  let handedOffBody = false;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const current = target.url;
      // The default transport connects to the validated address. An injected
      // fetchFn (tests) receives the pinned address alongside the request.
      const res = fetchFn
        ? await fetchFn(current.href, {
          headers,
          signal: controller.signal,
          redirect: 'manual',
          pinnedAddress: target.address,
        })
        : await pinnedRequest(current, {
          address: target.address,
          family: target.family,
          headers,
          signal: controller.signal,
        });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return { res, url: current };
        await res.body?.cancel?.().catch(() => {});
        const next = new URL(location, current);
        target = await resolvePublicTarget(next.href, { lookupFn });
        continue;
      }
      handedOffBody = true;
      return {
        res,
        url: current,
        readBody: async () => {
          try {
            return await readCapped(res, maxBytes, controller.signal);
          } finally {
            clearTimeout(timer);
          }
        },
      };
    }
    throw new Error(`too many redirects (>${MAX_REDIRECTS})`);
  } finally {
    if (!handedOffBody) clearTimeout(timer);
  }
}

async function readCapped(res, maxBytes, signal) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.subarray(0, maxBytes);
  }
  // Don't rely on the transport wiring the signal into the body stream:
  // cancel the reader ourselves when the deadline fires.
  const aborted = new Promise((_, reject) => {
    const onAbort = () => {
      reader.cancel().catch(() => {});
      reject(new Error('web_read timed out while reading the response body'));
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {});
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await Promise.race([reader.read(), aborted]);
    if (done) {
      // An aborted transport can end the stream cleanly; a truncated body
      // must not pass as complete.
      if (signal?.aborted) throw new Error('web_read timed out while reading the response body');
      break;
    }
    total += value.byteLength;
    chunks.push(Buffer.from(value));
    if (total >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}
