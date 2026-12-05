import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
// @ts-expect-error JS module without types
import { allScaffolds } from '../services/scaffoldRegistry.js';

const spec = getSpec() as { servers: Array<{ url: string; description?: string }>; paths: Record<string, any> };

// api.codebase.design does not resolve; the API is served from the app origin
// under /api/v1.
describe('OpenAPI servers', () => {
  it('lists the working production origin', () => {
    expect(spec.servers).toContainEqual({ url: 'https://codebase.design', description: 'Production' });
  });

  it('does not advertise the unresolvable api subdomain', () => {
    expect(spec.servers.map((server) => server.url)).not.toContain('https://api.codebase.design');
  });
});

describe('OpenAPI scaffold ids', () => {
  it('documents exactly the scaffold ids the registry knows', () => {
    const ids = allScaffolds().map((s: { id: string }) => s.id);
    const patchBody = spec.paths['/api/v1/projects/{id}'].patch.requestBody.content['application/json'].schema;
    expect(patchBody.properties.scaffoldId.enum).toEqual(ids);
    expect(ids.length).toBeGreaterThan(10);
  });
});
