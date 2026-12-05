import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const EDITOR = readFileSync(join(__dirname, 'components', 'FileEditorPanel.tsx'), 'utf-8');

describe('workspace preview fetch source contract', () => {
  it('reads file text through the authenticated API when previews have their own origin', () => {
    // A bare fetch of the preview route follows a redirect to the private
    // preview origin, which refuses it without the preview cookie.
    expect(EDITOR).toMatch(/if \(!getPreviewDomain\(\)\) \{\s*try \{\s*const resp = await fetch\(`\$\{base\}\/preview\//);
    expect(EDITOR).toMatch(/authedBackendFetch\(`\$\{base\}\/project\/\$\{encodeURIComponent\(projectId\)\}\/read-file/);
  });
});
