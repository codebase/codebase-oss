import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Base app domain verification', () => {
  it('publishes the issued Base app ID from the root document head', () => {
    const layout = fs.readFileSync(path.join(process.cwd(), 'app/layout.tsx'), 'utf8');

    expect(layout).toContain(
      '<meta name="base:app_id" content="6a58f8361d1438d1acdebdd7" />',
    );
  });
});
