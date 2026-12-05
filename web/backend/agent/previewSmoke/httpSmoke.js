/**
 * HTTP-level preview smoke: fetch the preview HTML and look for server-side
 * render failure signatures or an empty/stub document.
 */

// Unambiguous framework failure signatures — safe to match anywhere in the
// raw HTML.
const SSR_ERROR_PATTERNS = [
  /Error occurred prerendering/i,
  /<title>\s*5\d\d[^<]*<\/title>/i,
  /<title>\s*Application error[^<]*<\/title>/i,
];
// Bare error names are only evidence of a render failure on a SMALL page
// (error pages are short). Matching them anywhere in the raw HTML failed
// working apps whose __NEXT_DATA__/RSC payload serialized an error string or
// whose prose mentioned "TypeError:" — the same discipline
// findRenderedErrorText applies on the browser side (audit T1.2).
const SSR_ERROR_TEXT_PATTERNS = [
  /TypeError:[^\n]{0,200}/,
  /ReferenceError:[^\n]{0,200}/,
  /SyntaxError:[^\n]{0,200}/,
  /Module not found:[^\n]{0,200}/i,
];
const SSR_ERROR_TEXT_MAX_CHARS = 2_000;

function visiblePageText(html) {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const EMPTY_BODY = /<body[^>]*>\s*(<!--[^>]*-->)?\s*<\/body>/i;

/**
 * @param {{
 *   url: string,
 *   fetchFn?: typeof fetch,
 *   timeoutMs?: number,
 * }} opts
 * @returns {Promise<{ ok: true } | { ok: false, reason: string, evidence?: string }>}
 */
export async function smokePreview(opts) {
  const { url, fetchFn = globalThis.fetch, timeoutMs = 5_000 } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let html;
  try {
    const res = await fetchFn(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) {
      // Health probe already accepted 4xx as alive; smoke considers
      // 4xx on the homepage as "routed away from the user" → not OK.
      return { ok: false, reason: `HTTP ${res.status}` };
    }
    html = await res.text();
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : (err?.message || String(err)) };
  } finally {
    clearTimeout(timer);
  }

  for (const pattern of SSR_ERROR_PATTERNS) {
    const match = html.match(pattern);
    if (match) {
      return {
        ok: false,
        reason: 'render-error',
        evidence: match[0].slice(0, 200),
      };
    }
  }

  const pageText = visiblePageText(html);
  if (pageText.length <= SSR_ERROR_TEXT_MAX_CHARS) {
    for (const pattern of SSR_ERROR_TEXT_PATTERNS) {
      const match = pageText.match(pattern);
      if (match) {
        return {
          ok: false,
          reason: 'render-error',
          evidence: match[0].slice(0, 200),
        };
      }
    }
  }

  if (EMPTY_BODY.test(html)) {
    return { ok: false, reason: 'empty-body', evidence: '<body> rendered with no children' };
  }

  // Sanity floor — a real working HTML page has at least basic HTML
  // shape (<html>, <body>) and isn't a tiny stub. Below 100 bytes is
  // almost certainly an error page that didn't trip the patterns above.
  if (html.length < 100) {
    return { ok: false, reason: 'response-too-small', evidence: `html length=${html.length}` };
  }

  return { ok: true };
}
