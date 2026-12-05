/**
 * Inject x-codeSamples (TypeScript / Python / Rust) into every OpenAPI operation.
 *
 * Scalar API Reference reads OpenAPI's `x-codeSamples` extension and renders
 * the entries as code-sample tabs alongside its auto-generated httpsnippet
 * clients. Emitting samples per-operation means every endpoint surfaces a
 * first-party example in each language we support without anyone editing
 * @openapi JSDoc blocks by hand.
 *
 * Sample synthesis pipeline, per operation:
 *   1. URL          = servers[0].url + path
 *   2. Path params  → friendly placeholders, preferring parameter `example`
 *                     or `schema.example`/`schema.format` hints, falling
 *                     back to `YOUR_<NAME>`.
 *   3. Query params → appended as `?k=v&...`, same placeholder rules.
 *   4. Body         → `requestBody.content['application/json'].example`,
 *                     then `examples[0].value`, then a sample synthesized
 *                     from `schema` (with `$ref` resolution against
 *                     `components.schemas`).
 *
 * The output is deterministic — no Date.now()/Math.random() — so the spec
 * cache and any downstream snapshot tests stay stable.
 *
 * Hand-authored `x-codeSamples` on an operation are preserved; we never
 * overwrite manual work.
 */

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

const FIXED_DATE_TIME = '2026-01-01T00:00:00Z';
const FIXED_DATE      = '2026-01-01';
const FIXED_UUID      = '00000000-0000-0000-0000-000000000000';
const FIXED_EMAIL     = 'user@example.com';
const FIXED_URI       = 'https://example.com';

// ── Schema → sample synthesis ───────────────────────────────────

function resolveRef(ref, spec) {
  // OpenAPI refs look like '#/components/schemas/Project'.
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  const parts = ref.slice(2).split('/');
  let node = spec;
  for (const p of parts) {
    if (node && typeof node === 'object' && p in node) node = node[p];
    else return null;
  }
  return node;
}

function mergeAllOf(schema, spec, depth) {
  // allOf merges its members; later members win on key collisions.
  const merged = { type: 'object', properties: {}, required: [] };
  for (const part of schema.allOf) {
    const resolved = part?.$ref ? resolveRef(part.$ref, spec) : part;
    if (!resolved || typeof resolved !== 'object') continue;
    if (resolved.type && !merged.type) merged.type = resolved.type;
    if (resolved.properties) Object.assign(merged.properties, resolved.properties);
    if (Array.isArray(resolved.required)) merged.required.push(...resolved.required);
    if (resolved.example !== undefined && merged.example === undefined) merged.example = resolved.example;
  }
  return sampleFromSchema(merged, spec, depth);
}

function sampleFromSchema(schema, spec, depth = 0) {
  if (!schema || typeof schema !== 'object') return null;
  if (depth > 4) return null; // bail on deep recursion (e.g. Project → Owner → Project)

  if (schema.$ref) return sampleFromSchema(resolveRef(schema.$ref, spec), spec, depth);

  // Hand-set example always wins.
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;

  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  // Composition keywords.
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) return mergeAllOf(schema, spec, depth);
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) return sampleFromSchema(schema.oneOf[0], spec, depth);
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) return sampleFromSchema(schema.anyOf[0], spec, depth);

  switch (schema.type) {
    case 'string':
      if (schema.format === 'date-time') return FIXED_DATE_TIME;
      if (schema.format === 'date')      return FIXED_DATE;
      if (schema.format === 'uuid')      return FIXED_UUID;
      if (schema.format === 'email')     return FIXED_EMAIL;
      if (schema.format === 'uri' || schema.format === 'url') return FIXED_URI;
      if (schema.format === 'binary')    return '<binary>';
      return 'string';
    case 'integer':
    case 'number':
      if (typeof schema.minimum === 'number') return schema.minimum;
      return 0;
    case 'boolean':
      return false;
    case 'array': {
      const item = sampleFromSchema(schema.items, spec, depth + 1);
      return item === null ? [] : [item];
    }
    case 'object':
    case undefined: {
      // type may be omitted when properties is set — treat as object.
      if (!schema.properties) return {};
      const out = {};
      const required = new Set(schema.required || []);
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        // Always include required keys; include optional ones only at shallow depth
        // so deeply-nested objects don't blow up the sample.
        if (required.has(key) || depth < 2) {
          const v = sampleFromSchema(propSchema, spec, depth + 1);
          out[key] = v === null ? '<value>' : v;
        }
      }
      return out;
    }
    default:
      return null;
  }
}

// ── Parameter handling ──────────────────────────────────────────

// Hint-only resolution for path/query placeholders: we want a *meaningful*
// substitution (an explicit example, a format-derived value, an enum pick),
// not the schema walker's fallback strings like 'string' or 0 — those are
// worse than the friendly YOUR_<NAME> placeholder.
function paramHintValue(param, spec) {
  if (!param) return null;
  if (param.example !== undefined) return param.example;
  const s = param.schema;
  if (!s) return null;
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0];
  if (s.$ref) {
    const resolved = resolveRef(s.$ref, spec);
    if (resolved?.example !== undefined) return resolved.example;
    if (resolved?.default !== undefined) return resolved.default;
  }
  if (s.type === 'string') {
    if (s.format === 'uuid')      return FIXED_UUID;
    if (s.format === 'email')     return FIXED_EMAIL;
    if (s.format === 'uri' || s.format === 'url') return FIXED_URI;
    if (s.format === 'date-time') return FIXED_DATE_TIME;
    if (s.format === 'date')      return FIXED_DATE;
  }
  return null;
}

function placeholderFor(param, name, spec) {
  const v = paramHintValue(param, spec);
  if (v !== null && v !== undefined) return String(v);
  return 'YOUR_' + name.toUpperCase();
}

function mergedParameters(pathItem, operation) {
  const all = [];
  if (Array.isArray(pathItem?.parameters)) all.push(...pathItem.parameters);
  if (Array.isArray(operation?.parameters)) all.push(...operation.parameters);
  // Operation-level overrides path-level on (in, name) collision.
  const seen = new Map();
  for (const p of all) {
    if (!p || !p.name) continue;
    seen.set(`${p.in}:${p.name}`, p);
  }
  return [...seen.values()];
}

function applyPathParams(url, params, spec) {
  return url.replace(/\{([^}]+)\}/g, (_m, name) => {
    const p = params.find(x => x.in === 'path' && x.name === name);
    return encodeURIComponent(placeholderFor(p, name, spec));
  });
}

function buildQueryString(params, spec) {
  const qs = params
    .filter(p => p.in === 'query')
    .map(p => `${encodeURIComponent(p.name)}=${encodeURIComponent(placeholderFor(p, p.name, spec))}`);
  return qs.length === 0 ? '' : '?' + qs.join('&');
}

// ── Auth resolution ─────────────────────────────────────────────

/**
 * Resolve the auth scheme to render in the sample for this operation.
 * Returns one of:
 *   { kind: 'apiKey', headerName: 'X-API-Key', envVar: 'CODEBASE_API_KEY' }
 *   { kind: 'bearer', envVar: 'CODEBASE_API_KEY' }
 *   { kind: 'basic',  envVar: 'CODEBASE_API_KEY' }   // password from CODEBASE_PASSWORD
 *   { kind: 'none' }
 *
 * Picks the FIRST scheme listed in operation.security (or spec.security
 * when the operation doesn't override). Operations with `security: []`
 * (explicitly opting out) render the 'none' kind.
 */
function resolveAuth(operation, spec) {
  const opSec = operation?.security;
  const root  = spec?.security;
  const list  = Array.isArray(opSec) ? opSec : (Array.isArray(root) ? root : null);

  if (Array.isArray(opSec) && opSec.length === 0) return { kind: 'none' };
  if (!list || list.length === 0) return { kind: 'none' };

  const schemes = spec?.components?.securitySchemes ?? {};
  for (const requirement of list) {
    if (!requirement || typeof requirement !== 'object') continue;
    for (const schemeName of Object.keys(requirement)) {
      const scheme = schemes[schemeName];
      if (!scheme) continue;
      if (scheme.type === 'apiKey' && (scheme.in === 'header' || !scheme.in)) {
        return {
          kind: 'apiKey',
          headerName: scheme.name || 'X-API-Key',
          envVar: 'CODEBASE_API_KEY',
        };
      }
      if (scheme.type === 'http' && /^bearer$/i.test(String(scheme.scheme))) {
        return { kind: 'bearer', envVar: 'CODEBASE_API_KEY' };
      }
      if (scheme.type === 'http' && /^basic$/i.test(String(scheme.scheme))) {
        return { kind: 'basic', envVar: 'CODEBASE_API_KEY' };
      }
    }
  }
  return { kind: 'none' };
}

// ── Body resolution ─────────────────────────────────────────────

function bodyForOperation(operation, spec) {
  const json = operation?.requestBody?.content?.['application/json'];
  if (!json) return null;
  if (json.example !== undefined) return json.example;
  if (json.examples) {
    const first = Object.values(json.examples)[0];
    if (first?.value !== undefined) return first.value;
  }
  if (json.schema) {
    const sampled = sampleFromSchema(json.schema, spec, 0);
    return sampled === null ? null : sampled;
  }
  return null;
}

// ── Helpers ─────────────────────────────────────────────────────

// Pick the server that's most likely the URL a docs reader will paste from.
// Order of preference:
//   1. description matches /production|prod/i
//   2. URL host is api.codebase.design or *.codebase.design
//   3. URL is an HTTPS public host (not localhost / 127.0.0.1 / RFC1918)
//   4. First non-localhost entry
//   5. servers[0]
// Falls back to the localhost dev URL when the spec ships no servers list.
function fullBaseUrl(servers) {
  if (!Array.isArray(servers) || servers.length === 0) return 'http://localhost:3001';

  const isLocal = (u) => /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u);

  const byDesc = servers.find(s => /production|prod/i.test(String(s?.description ?? '')));
  if (byDesc?.url) return byDesc.url.replace(/\/$/, '');

  const byHost = servers.find(s => /^https:\/\/(api|docs)?\.?codebase\.design/i.test(String(s?.url ?? '')));
  if (byHost?.url) return byHost.url.replace(/\/$/, '');

  const byPublic = servers.find(s => typeof s?.url === 'string' && /^https:\/\//i.test(s.url) && !isLocal(s.url));
  if (byPublic?.url) return byPublic.url.replace(/\/$/, '');

  const byNonLocal = servers.find(s => typeof s?.url === 'string' && !isLocal(s.url));
  if (byNonLocal?.url) return byNonLocal.url.replace(/\/$/, '');

  return (servers[0].url || 'http://localhost:3001').replace(/\/$/, '');
}

function indentLines(str, prefix) {
  return str.split('\n').map((line, i) => (i === 0 ? line : prefix + line)).join('\n');
}

// ── Per-language renderers ──────────────────────────────────────

function tsAuthBlock(auth) {
  if (auth.kind === 'apiKey') {
    return {
      preamble: `// Auth: ${auth.headerName} header.\nconst apiKey = process.env.${auth.envVar}!;`,
      header:   `'${auth.headerName}': apiKey,`,
    };
  }
  if (auth.kind === 'bearer') {
    return {
      preamble: `// Auth: Bearer JWT.\nconst token = process.env.${auth.envVar}!;`,
      header:   `'Authorization': \`Bearer \${token}\`,`,
    };
  }
  if (auth.kind === 'basic') {
    return {
      preamble: `// Auth: HTTP Basic.\nconst basic = Buffer.from(process.env.${auth.envVar}! + ':' + process.env.CODEBASE_PASSWORD!).toString('base64');`,
      header:   `'Authorization': \`Basic \${basic}\`,`,
    };
  }
  return { preamble: '// No authentication required.', header: null };
}

function pyAuthBlock(auth) {
  if (auth.kind === 'apiKey') {
    return {
      preamble: `api_key = os.environ['${auth.envVar}']`,
      header:   `        '${auth.headerName}': api_key,`,
    };
  }
  if (auth.kind === 'bearer') {
    return {
      preamble: `token = os.environ['${auth.envVar}']`,
      header:   `        'Authorization': f'Bearer {token}',`,
    };
  }
  if (auth.kind === 'basic') {
    return {
      preamble: `auth = (os.environ['${auth.envVar}'], os.environ['CODEBASE_PASSWORD'])`,
      header:   null,
      basic: true,
    };
  }
  return { preamble: '# No authentication required.', header: null };
}

function rsAuthBlock(auth) {
  if (auth.kind === 'apiKey') {
    return {
      let:    `let api_key = env::var("${auth.envVar}")?;`,
      header: `.header("${auth.headerName}", api_key)`,
    };
  }
  if (auth.kind === 'bearer') {
    return {
      let:    `let token = env::var("${auth.envVar}")?;`,
      header: `.bearer_auth(token)`,
    };
  }
  if (auth.kind === 'basic') {
    return {
      let:    `let user = env::var("${auth.envVar}")?;\n    let pass = env::var("CODEBASE_PASSWORD")?;`,
      header: `.basic_auth(user, Some(pass))`,
    };
  }
  return { let: '', header: null };
}

function renderTypeScript({ method, url, body, auth }) {
  const hasBody = body !== null && method !== 'GET' && method !== 'HEAD';
  const bodyLine = hasBody
    ? `,\n  body: JSON.stringify(${indentLines(JSON.stringify(body, null, 2), '  ')})`
    : '';
  const a = tsAuthBlock(auth);
  const headers = [
    a.header,
    `'Content-Type': 'application/json',`,
  ].filter(Boolean).map(h => `    ${h}`).join('\n');
  return `${a.preamble}

const res = await fetch('${url}', {
  method: '${method}',
  headers: {
${headers}
  }${bodyLine}
});

if (!res.ok) throw new Error(\`\${res.status} \${await res.text()}\`);
const data = await res.json();
console.log(data);`;
}

function renderPython({ method, url, body, auth }) {
  const hasBody = body !== null && method !== 'GET' && method !== 'HEAD';
  const py = method.toLowerCase();
  const bodyLine = hasBody
    ? `,\n    json=${indentLines(JSON.stringify(body, null, 4), '    ')}`
    : '';
  const a = pyAuthBlock(auth);
  const headerLines = [
    a.header,
    `        'Content-Type': 'application/json',`,
  ].filter(Boolean).join('\n');
  const authParam = a.basic ? `,\n    auth=auth` : '';
  return `import os
import requests

${a.preamble}

response = requests.${py}(
    '${url}',
    headers={
${headerLines}
    }${authParam}${bodyLine}
)
response.raise_for_status()
print(response.json())`;
}

function renderRust({ method, url, body, auth }) {
  const hasBody = body !== null && method !== 'GET' && method !== 'HEAD';
  const rs = method.toLowerCase();
  const bodyLine = hasBody
    ? `\n        .json(&serde_json::json!(${indentLines(JSON.stringify(body, null, 4), '        ')}))`
    : '';
  const a = rsAuthBlock(auth);
  const letBlock = a.let ? `    ${a.let}\n` : '';
  const authHeader = a.header ? `\n        ${a.header}` : '';
  return `// Cargo.toml:
//   reqwest    = { version = "0.12", features = ["json"] }
//   serde_json = "1"
//   tokio      = { version = "1", features = ["full"] }

use std::env;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
${letBlock}    let client = reqwest::Client::new();

    let res = client
        .${rs}("${url}")${authHeader}
        .header("Content-Type", "application/json")${bodyLine}
        .send()
        .await?;

    let data: serde_json::Value = res.json().await?;
    println!("{:#?}", data);
    Ok(())
}`;
}

// ── Public API ──────────────────────────────────────────────────

/**
 * Mutate `spec` in place: every operation under `spec.paths` gains
 * `x-codeSamples: [TypeScript, Python, Rust]`. Operations carrying
 * hand-authored `x-codeSamples` are left alone.
 *
 * Returns the same `spec` reference for convenience.
 */
export function injectCodeSamples(spec) {
  if (!spec || typeof spec !== 'object' || !spec.paths) return spec;

  const baseUrl = fullBaseUrl(spec.servers);

  for (const [pathStr, pathItem] of Object.entries(spec.paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const m of HTTP_METHODS) {
      const operation = pathItem[m];
      if (!operation) continue;
      if (Array.isArray(operation['x-codeSamples']) && operation['x-codeSamples'].length > 0) continue;

      const params = mergedParameters(pathItem, operation);
      const pathPart = applyPathParams(pathStr, params, spec);
      const queryPart = buildQueryString(params, spec);
      const url = baseUrl + pathPart + queryPart;

      const ctx = {
        method: m.toUpperCase(),
        url,
        body: bodyForOperation(operation, spec),
        auth: resolveAuth(operation, spec),
      };

      operation['x-codeSamples'] = [
        { lang: 'TypeScript', label: 'TypeScript', source: renderTypeScript(ctx) },
        { lang: 'Python',     label: 'Python',     source: renderPython(ctx) },
        { lang: 'Rust',       label: 'Rust',       source: renderRust(ctx) },
      ];
    }
  }
  return spec;
}

// Internal exports — used by tests, not by application code.
export const __test = {
  sampleFromSchema,
  resolveRef,
  mergedParameters,
  buildQueryString,
  applyPathParams,
  resolveAuth,
  fullBaseUrl,
};
