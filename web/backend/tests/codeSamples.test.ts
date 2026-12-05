import { describe, it, expect } from 'vitest';
// @ts-expect-error — JS module without types, intentional
import { injectCodeSamples, __test } from '../lib/codeSamples.js';
// @ts-expect-error — JS module without types, intentional
import { getSpec } from '../lib/openapi.js';

const {
  sampleFromSchema,
  resolveRef,
  mergedParameters,
  buildQueryString,
  applyPathParams,
  resolveAuth,
  fullBaseUrl,
} = __test;

type Sample = { lang: string; label: string; source: string };
type Operation = {
  summary?: string;
  parameters?: Array<{ in: string; name: string; required?: boolean; example?: unknown; schema?: Record<string, unknown> }>;
  requestBody?: {
    content: {
      'application/json': {
        example?: unknown;
        examples?: Record<string, { value: unknown }>;
        schema?: Record<string, unknown>;
      };
    };
  };
  'x-codeSamples'?: Sample[];
};
type Spec = {
  servers?: { url: string }[];
  components?: { schemas?: Record<string, unknown> };
  paths: Record<string, Record<string, Operation> & { parameters?: Operation['parameters'] }>;
};

function baseSpec(): Spec {
  return {
    servers: [{ url: 'https://api.codebase.design' }],
    paths: {
      '/api/v1/projects': {
        get: { summary: 'list projects' },
        post: {
          summary: 'create project',
          requestBody: {
            content: {
              'application/json': {
                example: { name: 'Hello', prompt: 'A counter button' },
              },
            },
          },
        },
      },
      '/api/v1/projects/{id}': {
        get: { summary: 'get project' },
      },
    },
  };
}

describe('injectCodeSamples — top-level shape', () => {
  it('adds TypeScript, Python, and Rust to every operation', () => {
    const spec = injectCodeSamples(baseSpec()) as Spec;
    const langs = (op: Operation) => op['x-codeSamples']!.map(s => s.lang);
    expect(langs(spec.paths['/api/v1/projects']!.get!)).toEqual(['TypeScript', 'Python', 'Rust']);
    expect(langs(spec.paths['/api/v1/projects']!.post!)).toEqual(['TypeScript', 'Python', 'Rust']);
    expect(langs(spec.paths['/api/v1/projects/{id}']!.get!)).toEqual(['TypeScript', 'Python', 'Rust']);
  });

  it('preserves hand-authored x-codeSamples', () => {
    const spec = baseSpec();
    spec.paths['/api/v1/projects']!.get!['x-codeSamples'] = [
      { lang: 'Go', label: 'Go', source: 'hand-rolled' },
    ];
    injectCodeSamples(spec);
    const samples = spec.paths['/api/v1/projects']!.get!['x-codeSamples']!;
    expect(samples).toHaveLength(1);
    expect(samples[0]!.lang).toBe('Go');
  });

  it('falls back to localhost when servers is missing', () => {
    const spec: Spec = { paths: { '/api/v1/health': { get: {} } } };
    injectCodeSamples(spec);
    const ts = spec.paths['/api/v1/health']!.get!['x-codeSamples']![0]!.source;
    expect(ts).toContain('http://localhost:3001/api/v1/health');
  });

  it('produces deterministic output across two runs', () => {
    const a = JSON.stringify(injectCodeSamples(baseSpec()));
    const b = JSON.stringify(injectCodeSamples(baseSpec()));
    expect(a).toBe(b);
  });
});

describe('body resolution', () => {
  it('uses requestBody.example as the body', () => {
    const spec = injectCodeSamples(baseSpec()) as Spec;
    const post = spec.paths['/api/v1/projects']!.post!['x-codeSamples']!;
    for (const lang of ['TypeScript', 'Python', 'Rust'] as const) {
      const src = post.find(s => s.lang === lang)!.source;
      expect(src).toContain('"Hello"');
      expect(src).toContain('"A counter button"');
    }
  });

  it('falls back to requestBody.examples[0].value', () => {
    const spec: Spec = {
      servers: [{ url: 'https://api.x' }],
      paths: {
        '/x': {
          post: {
            requestBody: {
              content: { 'application/json': { examples: { default: { value: { foo: 'bar' } } } } },
            },
          },
        },
      },
    };
    injectCodeSamples(spec);
    const ts = spec.paths['/x']!.post!['x-codeSamples']![0]!.source;
    expect(ts).toContain('"foo"');
    expect(ts).toContain('"bar"');
  });

  it('synthesizes a body from the requestBody.schema when no example is set', () => {
    const spec: Spec = {
      servers: [{ url: 'https://api.x' }],
      paths: {
        '/x': {
          post: {
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['name', 'count'],
                    properties: {
                      name:   { type: 'string' },
                      count:  { type: 'integer' },
                      active: { type: 'boolean' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };
    injectCodeSamples(spec);
    const ts = spec.paths['/x']!.post!['x-codeSamples']![0]!.source;
    expect(ts).toContain('"name"');
    expect(ts).toContain('"count"');
    expect(ts).toContain('false');
  });

  it('omits the body block on GET (even if requestBody is present)', () => {
    const spec = injectCodeSamples(baseSpec()) as Spec;
    const ts = spec.paths['/api/v1/projects']!.get!['x-codeSamples']![0]!.source;
    expect(ts).not.toContain('JSON.stringify');
  });
});

describe('schema → sample resolver', () => {
  const spec: Spec = {
    paths: {},
    components: {
      schemas: {
        Project: {
          type: 'object',
          required: ['id', 'name'],
          properties: {
            id:        { type: 'string', format: 'uuid' },
            name:      { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
            owner:     { $ref: '#/components/schemas/User' },
          },
        },
        User: {
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email' },
            url:   { type: 'string', format: 'uri' },
          },
        },
      },
    },
  };

  it('resolveRef walks #/components/schemas paths', () => {
    expect(resolveRef('#/components/schemas/User', spec)).toEqual(
      (spec.components!.schemas as Record<string, unknown>).User
    );
    expect(resolveRef('#/components/schemas/Missing', spec)).toBeNull();
  });

  it('honors format hints (uuid, date-time, email, uri)', () => {
    const sample = sampleFromSchema(
      { $ref: '#/components/schemas/Project' },
      spec,
    ) as Record<string, unknown>;
    expect(sample.id).toBe('00000000-0000-0000-0000-000000000000');
    expect(sample.createdAt).toBe('2026-01-01T00:00:00Z');
    expect((sample.owner as Record<string, unknown>).email).toBe('user@example.com');
    expect((sample.owner as Record<string, unknown>).url).toBe('https://example.com');
  });

  it('picks the first enum value when present', () => {
    const v = sampleFromSchema({ type: 'string', enum: ['ready', 'building', 'failed'] }, spec);
    expect(v).toBe('ready');
  });

  it('uses default when set, ahead of falling back to type defaults', () => {
    const v = sampleFromSchema({ type: 'string', default: 'preset' }, spec);
    expect(v).toBe('preset');
  });

  it('handles arrays by sampling one item from items', () => {
    const v = sampleFromSchema({ type: 'array', items: { type: 'integer' } }, spec);
    expect(v).toEqual([0]);
  });

  it('merges allOf members and includes their required fields', () => {
    const v = sampleFromSchema(
      {
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
          { type: 'object', properties: { b: { type: 'integer' } }, required: ['b'] },
        ],
      },
      spec,
    ) as Record<string, unknown>;
    expect(v).toMatchObject({ a: 'string', b: 0 });
  });

  it('picks the first variant of oneOf / anyOf', () => {
    const v = sampleFromSchema(
      { oneOf: [{ type: 'string' }, { type: 'integer' }] },
      spec,
    );
    expect(v).toBe('string');
  });

  it('treats missing type with properties as object', () => {
    const v = sampleFromSchema(
      { properties: { x: { type: 'boolean' } } },
      spec,
    );
    expect(v).toEqual({ x: false });
  });

  it('caps recursion depth so cyclic refs do not blow the stack', () => {
    const cyclic: Spec = {
      paths: {},
      components: {
        schemas: {
          Node: {
            type: 'object',
            required: ['id'],
            properties: {
              id:   { type: 'string' },
              next: { $ref: '#/components/schemas/Node' },
            },
          },
        },
      },
    };
    const v = sampleFromSchema({ $ref: '#/components/schemas/Node' }, cyclic);
    expect(v).toBeTypeOf('object');
    // The sample exists and the test does not stack-overflow — depth cap held.
  });
});

describe('parameters', () => {
  it('mergedParameters de-dupes by (in, name) with operation overriding path-item', () => {
    const merged = mergedParameters(
      { parameters: [{ in: 'query', name: 'limit', schema: { type: 'integer', default: 10 } }] },
      { parameters: [{ in: 'query', name: 'limit', schema: { type: 'integer', default: 50 } }] },
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]!.schema!.default).toBe(50);
  });

  it('substitutes path placeholders from parameter examples', () => {
    const url = applyPathParams(
      '/api/v1/projects/{id}',
      [{ in: 'path', name: 'id', example: 'p_abc123' }],
      {} as Spec,
    );
    expect(url).toBe('/api/v1/projects/p_abc123');
  });

  it('falls back to YOUR_<NAME> when no example or schema sample is available', () => {
    const url = applyPathParams(
      '/api/v1/projects/{id}',
      [],
      {} as Spec,
    );
    expect(url).toBe('/api/v1/projects/YOUR_ID');
  });

  it('uses schema format to derive a path placeholder', () => {
    const url = applyPathParams(
      '/api/v1/projects/{id}',
      [{ in: 'path', name: 'id', schema: { type: 'string', format: 'uuid' } }],
      {} as Spec,
    );
    expect(url).toBe('/api/v1/projects/00000000-0000-0000-0000-000000000000');
  });

  it('appends query parameters as ?k=v&k2=v2', () => {
    const qs = buildQueryString(
      [
        { in: 'query', name: 'limit',  schema: { type: 'integer', default: 25 } },
        { in: 'query', name: 'cursor', schema: { type: 'string',  example: 'next_page' } },
        { in: 'header', name: 'X-Trace', schema: { type: 'string' } }, // ignored
      ],
      {} as Spec,
    );
    expect(qs).toBe('?limit=25&cursor=next_page');
  });

  it('falls back to YOUR_<NAME> for query params with only a generic schema type', () => {
    const qs = buildQueryString(
      [{ in: 'query', name: 'cursor', schema: { type: 'string' } }],
      {} as Spec,
    );
    expect(qs).toBe('?cursor=YOUR_CURSOR');
  });

  it('falls back to YOUR_<NAME> for path params with only a generic schema type', () => {
    const url = applyPathParams(
      '/api/v1/projects/{prefix}',
      [{ in: 'path', name: 'prefix', schema: { type: 'string' } }],
      {} as Spec,
    );
    expect(url).toBe('/api/v1/projects/YOUR_PREFIX');
  });

  it('encodes query values containing special characters', () => {
    const qs = buildQueryString(
      [{ in: 'query', name: 'q', schema: { type: 'string', example: 'hello world & friends' } }],
      {} as Spec,
    );
    expect(qs).toBe('?q=hello%20world%20%26%20friends');
  });

  it('returns empty string when no query params are present', () => {
    expect(buildQueryString([], {} as Spec)).toBe('');
  });
});

describe('server selection (fullBaseUrl)', () => {
  it('prefers a server whose description matches /production/', () => {
    expect(fullBaseUrl([
      { url: 'http://localhost:3001',          description: 'Current' },
      { url: 'https://staging.codebase.design', description: 'Staging' },
      { url: 'https://api.codebase.design',     description: 'Production' },
    ])).toBe('https://api.codebase.design');
  });

  it('falls back to the codebase.design host when no description hints', () => {
    expect(fullBaseUrl([
      { url: 'http://localhost:3001' },
      { url: 'https://api.codebase.design' },
    ])).toBe('https://api.codebase.design');
  });

  it('skips localhost when picking the public HTTPS server', () => {
    expect(fullBaseUrl([
      { url: 'http://localhost:3001' },
      { url: 'https://api.example.com' },
    ])).toBe('https://api.example.com');
  });

  it('strips a trailing slash', () => {
    expect(fullBaseUrl([{ url: 'https://api.codebase.design/' }])).toBe('https://api.codebase.design');
  });

  it('falls back to localhost when no servers list ships', () => {
    expect(fullBaseUrl(undefined)).toBe('http://localhost:3001');
    expect(fullBaseUrl([])).toBe('http://localhost:3001');
  });
});

describe('auth resolution (resolveAuth)', () => {
  const spec = {
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        BasicAuth:  { type: 'http', scheme: 'basic' },
      },
    },
    security: [{ ApiKeyAuth: [] }, { BearerAuth: [] }],
  };

  it('picks the first scheme listed when the operation does not override', () => {
    const auth = resolveAuth({}, spec);
    expect(auth.kind).toBe('apiKey');
    expect(auth.headerName).toBe('X-API-Key');
  });

  it('honors operation.security override', () => {
    expect(resolveAuth({ security: [{ BearerAuth: [] }] }, spec).kind).toBe('bearer');
  });

  it('renders { kind: none } when an operation opts out via security: []', () => {
    expect(resolveAuth({ security: [] }, spec).kind).toBe('none');
  });

  it('handles HTTP basic', () => {
    expect(resolveAuth({ security: [{ BasicAuth: [] }] }, spec).kind).toBe('basic');
  });

  it('returns { kind: none } when neither operation nor spec sets security', () => {
    expect(resolveAuth({}, { components: { securitySchemes: {} } }).kind).toBe('none');
  });
});

describe('renderers — auth header propagation', () => {
  const baseAuthSpec = {
    servers: [{ url: 'https://api.x' }],
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        BearerAuth: { type: 'http', scheme: 'bearer' },
      },
    },
    paths: {} as Record<string, Record<string, Operation>>,
  };

  it('TS uses fetch with X-API-Key when ApiKeyAuth is selected', () => {
    const spec = { ...baseAuthSpec, security: [{ ApiKeyAuth: [] }], paths: { '/x': { get: {} as Operation } } };
    injectCodeSamples(spec);
    const ts = spec.paths['/x']!.get!['x-codeSamples']![0]!.source;
    expect(ts).toContain(`'X-API-Key': apiKey`);
    expect(ts).not.toContain('Authorization');
  });

  it('TS uses Bearer header when BearerAuth is selected', () => {
    const spec = { ...baseAuthSpec, security: [{ BearerAuth: [] }], paths: { '/x': { get: {} as Operation } } };
    injectCodeSamples(spec);
    const ts = spec.paths['/x']!.get!['x-codeSamples']![0]!.source;
    expect(ts).toContain('Authorization');
    expect(ts).toContain('Bearer ${token}');
    expect(ts).not.toContain('X-API-Key');
  });

  it('Rust uses .bearer_auth(token) for BearerAuth', () => {
    const spec = { ...baseAuthSpec, security: [{ BearerAuth: [] }], paths: { '/x': { get: {} as Operation } } };
    injectCodeSamples(spec);
    const rs = spec.paths['/x']!.get!['x-codeSamples']![2]!.source;
    expect(rs).toContain('.bearer_auth(token)');
  });

  it('Python uses requests.auth tuple for HTTP basic', () => {
    const spec = {
      ...baseAuthSpec,
      components: {
        securitySchemes: {
          BasicAuth: { type: 'http', scheme: 'basic' },
        },
      },
      security: [{ BasicAuth: [] }],
      paths: { '/x': { get: {} as Operation } },
    };
    injectCodeSamples(spec);
    const py = spec.paths['/x']!.get!['x-codeSamples']![1]!.source;
    expect(py).toContain('auth=auth');
    expect(py).toContain("os.environ['CODEBASE_API_KEY']");
  });

  it('omits auth when security is explicitly opted out', () => {
    const spec = { ...baseAuthSpec, paths: { '/x': { get: { security: [] } as Operation } } };
    injectCodeSamples(spec);
    const ts = spec.paths['/x']!.get!['x-codeSamples']![0]!.source;
    expect(ts).toContain('No authentication required');
    expect(ts).not.toContain('Authorization');
    expect(ts).not.toContain('X-API-Key');
  });
});

describe('integration: live spec via getSpec()', () => {
  // The full spec is built once per test process (cached inside getSpec).
  // We hold a reference and walk it across multiple assertions.
  const spec = getSpec();

  type LiveOp = { method: string; path: string; op: Operation };
  function eachOperation(): LiveOp[] {
    const out: LiveOp[] = [];
    for (const [pathStr, item] of Object.entries(spec.paths || {}) as [string, Record<string, Operation>][]) {
      for (const m of ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'] as const) {
        if (item[m]) out.push({ method: m.toUpperCase(), path: pathStr, op: item[m]! });
      }
    }
    return out;
  }

  // Pull URL out of a TypeScript sample. The TS template is the canonical
  // source for these checks because all three language renderers consume
  // the exact same `url` value before formatting.
  function urlFromTs(ts: string): string | null {
    const m = ts.match(/fetch\('([^']+)'/);
    return m ? m[1]! : null;
  }
  function bodyFromTs(ts: string): string | null {
    const m = ts.match(/JSON\.stringify\(([\s\S]+?)\)\s*\n}\);/);
    return m ? m[1]!.trim() : null;
  }

  it('spec is OpenAPI 3.1 with at least one operation', () => {
    expect(spec.openapi).toBe('3.1.0');
    expect(eachOperation().length).toBeGreaterThan(0);
  });

  it('every operation carries TypeScript, Python, and Rust samples', () => {
    const missing: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const samples = op['x-codeSamples'];
      const langs = Array.isArray(samples) ? samples.map(s => s.lang) : [];
      const ok = langs.includes('TypeScript') && langs.includes('Python') && langs.includes('Rust');
      if (!ok) missing.push(`${method} ${path} → got [${langs.join(',')}]`);
    }
    expect(missing, `operations missing samples:\n${missing.join('\n')}`).toEqual([]);
  });

  it('every sample has non-empty lang, label, and source', () => {
    const broken: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      for (const s of op['x-codeSamples']!) {
        if (!s.lang || !s.label || !s.source || s.source.length < 50) {
          broken.push(`${method} ${path} → ${JSON.stringify(s).slice(0, 80)}`);
        }
      }
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('every sample URL is parseable by the WHATWG URL parser', () => {
    const bad: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const url = urlFromTs(op['x-codeSamples']![0]!.source);
      if (!url) { bad.push(`${method} ${path}: no URL extracted`); continue; }
      try { new URL(url); }
      catch { bad.push(`${method} ${path}: ${url}`); }
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('no sample URL contains a leftover {param} placeholder', () => {
    const leftover: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const url = urlFromTs(op['x-codeSamples']![0]!.source) ?? '';
      if (/\{[^}]+\}/.test(url)) leftover.push(`${method} ${path}: ${url}`);
    }
    expect(leftover, leftover.join('\n')).toEqual([]);
  });

  it('every sample URL uses the production codebase.design host', () => {
    const wrongHost: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const url = urlFromTs(op['x-codeSamples']![0]!.source) ?? '';
      if (!/^https:\/\/(api|docs|www)?\.?codebase\.design/.test(url)) {
        wrongHost.push(`${method} ${path}: ${url}`);
      }
    }
    expect(wrongHost, wrongHost.join('\n')).toEqual([]);
  });

  it('every body-bearing sample serializes valid JSON in the body', () => {
    const invalid: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      if (method === 'GET' || method === 'HEAD') continue;
      const ts = op['x-codeSamples']![0]!.source;
      const body = bodyFromTs(ts);
      if (!body) continue;          // some POST/PATCH ops legitimately have no body
      try { JSON.parse(body); }
      catch { invalid.push(`${method} ${path}: body did not JSON.parse`); }
    }
    expect(invalid, invalid.join('\n')).toEqual([]);
  });

  it('every TS sample references process.env.CODEBASE_API_KEY (or opts out)', () => {
    const bad: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const ts = op['x-codeSamples']![0]!.source;
      const optedOut = ts.includes('No authentication required');
      const hasEnv = ts.includes('process.env.CODEBASE_API_KEY');
      if (!optedOut && !hasEnv) bad.push(`${method} ${path}`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('Python samples import os + requests and call response.raise_for_status()', () => {
    for (const { op } of eachOperation()) {
      const py = op['x-codeSamples']!.find(s => s.lang === 'Python')!.source;
      expect(py).toMatch(/^import os\s*$/m);
      expect(py).toMatch(/^import requests\s*$/m);
      expect(py).toContain('response.raise_for_status()');
    }
  });

  it('Rust samples set up reqwest::Client and use #[tokio::main]', () => {
    for (const { op } of eachOperation()) {
      const rs = op['x-codeSamples']!.find(s => s.lang === 'Rust')!.source;
      expect(rs).toContain('#[tokio::main]');
      expect(rs).toContain('reqwest::Client::new()');
      expect(rs).toContain('.send()');
    }
  });

  it('TS, Python, and Rust samples for a given op all target the same URL', () => {
    const mismatches: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const ts = op['x-codeSamples']!.find(s => s.lang === 'TypeScript')!.source;
      const py = op['x-codeSamples']!.find(s => s.lang === 'Python')!.source;
      const rs = op['x-codeSamples']!.find(s => s.lang === 'Rust')!.source;
      const tsUrl = ts.match(/fetch\('([^']+)'/)?.[1];
      const pyUrl = py.match(/'(https?:\/\/[^']+)'/)?.[1];
      const rsUrl = rs.match(/"(https?:\/\/[^"]+)"/)?.[1];
      if (!(tsUrl && pyUrl && rsUrl && tsUrl === pyUrl && pyUrl === rsUrl)) {
        mismatches.push(`${method} ${path}: ts=${tsUrl} py=${pyUrl} rs=${rsUrl}`);
      }
    }
    expect(mismatches, mismatches.join('\n')).toEqual([]);
  });

  it('TS auth header matches operation security: ApiKey → X-API-Key, Bearer → Authorization', () => {
    const wrong: string[] = [];
    for (const { method, path, op } of eachOperation()) {
      const ts = op['x-codeSamples']!.find(s => s.lang === 'TypeScript')!.source;
      const security = (op as { security?: Array<Record<string, unknown>> }).security
        ?? (spec as { security?: Array<Record<string, unknown>> }).security
        ?? [];
      // Operation explicitly opted out: security: []
      if (Array.isArray((op as { security?: unknown[] }).security) && (op as { security: unknown[] }).security.length === 0) {
        if (!ts.includes('No authentication required')) wrong.push(`${method} ${path}: opted-out but rendered auth`);
        continue;
      }
      if (security.length === 0) continue;
      const firstScheme = Object.keys(security[0]!)[0];
      if (firstScheme === 'ApiKeyAuth' && !ts.includes(`'X-API-Key'`)) wrong.push(`${method} ${path}: missing X-API-Key`);
      if (firstScheme === 'BearerAuth' && !ts.includes('Bearer ${token}')) wrong.push(`${method} ${path}: missing Bearer header`);
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
  });

  it('produces deterministic output across two getSpec() calls', () => {
    // Cache key: two consecutive calls must serialize identically. Catches
    // accidental Math.random / Date.now in the renderer pipeline.
    const a = JSON.stringify(getSpec());
    const b = JSON.stringify(getSpec());
    expect(a).toBe(b);
  });
});

describe('integration: Express round-trip', () => {
  it('the apiDocs router serves /api-docs/json and /api-docs end-to-end', async () => {
    const expressMod = await import('express');
    const express = (expressMod as unknown as { default: () => unknown }).default;
    const routerMod = await import('../routes/apiDocs.js');
    const router = (routerMod as unknown as { default: unknown }).default;

    const app = (express as () => { use: (r: unknown) => void; listen: (port: number, cb: () => void) => { address: () => { port: number }; close: () => void } })();
    app.use(router);

    await new Promise<void>((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', async () => {
        try {
          const port = server.address().port;
          const json = await fetch(`http://127.0.0.1:${port}/api-docs/json`).then(r => r.json()) as { openapi: string; paths: Record<string, unknown> };
          expect(json.openapi).toBe('3.1.0');
          expect(Object.keys(json.paths).length).toBeGreaterThan(0);

          const html = await fetch(`http://127.0.0.1:${port}/api-docs`).then(r => r.text());
          expect(html.length).toBeGreaterThan(500);
          // The Scalar shell points its client-side fetch at /api-docs/json
          expect(html).toContain('/api-docs/json');
          // And it actually identifies as a Scalar reference
          expect(html.toLowerCase()).toMatch(/scalar/);

          server.close();
          resolve();
        } catch (err) {
          server.close();
          reject(err);
        }
      });
    });
  });
});

describe('end-to-end URL composition', () => {
  it('renders path params + query string + base URL together', () => {
    const spec: Spec = {
      servers: [{ url: 'https://api.codebase.design' }],
      paths: {
        '/api/v1/projects/{id}/builds': {
          get: {
            parameters: [
              { in: 'path',  name: 'id',     example: 'p_abc' },
              { in: 'query', name: 'status', schema: { type: 'string', enum: ['ready', 'failed'] } },
              { in: 'query', name: 'limit',  schema: { type: 'integer', default: 25 } },
            ],
          },
        },
      },
    };
    injectCodeSamples(spec);
    const ts = spec.paths['/api/v1/projects/{id}/builds']!.get!['x-codeSamples']![0]!.source;
    expect(ts).toContain('https://api.codebase.design/api/v1/projects/p_abc/builds?status=ready&limit=25');
  });
});
