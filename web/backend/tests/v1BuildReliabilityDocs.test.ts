import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';

const spec = getSpec() as { paths: Record<string, any>; components: Record<string, any> };

describe('OpenAPI docs for build reliability', () => {
  it('defines the Idempotency-Key header parameter', () => {
    const param = spec.components.parameters?.IdempotencyKey;
    expect(param).toMatchObject({ in: 'header', name: 'Idempotency-Key', required: false });
    expect(param.schema.maxLength).toBe(255);
  });

  for (const [path, method] of [
    ['/api/v1/builds', 'post'],
    ['/api/v1/builds/{sessionId}/retry', 'post'],
    ['/api/v1/builds/{sessionId}/resume', 'post'],
  ]) {
    it(`documents Idempotency-Key on ${method.toUpperCase()} ${path}`, () => {
      const op = spec.paths[path][method];
      expect(op.parameters).toEqual(expect.arrayContaining([
        { $ref: '#/components/parameters/IdempotencyKey' },
      ]));
      expect(op.responses['409'].description).toMatch(/Idempotency-Key/);
    });
  }

  for (const [path, method] of [
    ['/api/v1/builds', 'post'],
    ['/api/v1/builds/{sessionId}/retry', 'post'],
    ['/api/v1/builds/{sessionId}/resume', 'post'],
  ]) {
    it(`documents the 402 key-budget-exhausted refusal on ${method.toUpperCase()} ${path}`, () => {
      const res = spec.paths[path][method].responses['402'];
      expect(res.description).toMatch(/key-budget-exhausted/);
      expect(res.description).toMatch(/Settings → API keys/);
      const props = res.content['application/json'].schema.properties;
      expect(props.code.description).toMatch(/key-budget-exhausted/);
      expect(Object.keys(props)).toEqual(expect.arrayContaining(['error', 'error_description', 'code', 'keyBudget']));
      expect(Object.keys(props.keyBudget.properties)).toEqual(
        expect.arrayContaining(['prefix', 'budgetCredits', 'creditsSpent', 'creditsRemaining']),
      );
    });
  }

  it('documents that build status survives a restart', () => {
    const op = spec.paths['/api/v1/builds/{sessionId}/status'].get;
    expect(op.description).toMatch(/restart/i);
    const schema = op.responses['200'].content['application/json'].schema;
    // The status fields sit beside the shared BuildHandoff schema in an allOf.
    const props = Object.assign({}, ...(schema.allOf || [schema]).map((part: any) => part.properties || {}));
    expect(Object.keys(props)).toEqual(expect.arrayContaining(['error', 'interrupted', 'fileCount', 'finishedAt']));
    expect(op.responses['503']).toBeDefined();
  });
});
