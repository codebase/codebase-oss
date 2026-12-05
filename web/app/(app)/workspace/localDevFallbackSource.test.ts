import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(
  join(__dirname, '[id]', 'page.tsx'),
  'utf-8',
);

describe('workspace local dev fallback source contract', () => {
  it('gates missing Convex before the workspace hooks mount', () => {
    expect(SOURCE).toMatch(/useConvexAvailability/);
    expect(SOURCE).toMatch(/WorkspaceLocalDevFallback/);
    expect(SOURCE).toMatch(/if \(required && !available\)/);
    expect(SOURCE).toMatch(/return <WorkspaceLocalDevFallback \/>/);
  });
});
