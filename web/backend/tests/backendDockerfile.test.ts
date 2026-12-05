import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

describe('backend production image contract', () => {
  it('ships the scaffold registry and runtime Convex API at source-resolved paths', async () => {
    const dockerfile = await readFile(path.resolve(process.cwd(), 'Dockerfile'), 'utf-8');

    expect(dockerfile).toContain('ARG NODE_VERSION=22.16.0');
    expect(dockerfile.match(/FROM node:\$\{NODE_VERSION\}-alpine/g)).toHaveLength(2);
    expect(dockerfile).toContain('COPY scaffolding/ /scaffolding/');
    expect(dockerfile).toContain('COPY --from=builder /convex-src /convex');
    expect(dockerfile).toContain('ln -s /app/node_modules /convex/node_modules');
    expect(dockerfile).toContain('test -f /scaffolding/scaffold-vanilla/.codebase/scaffold-manifest.json');
    expect(dockerfile).toContain("import('/convex/_generated/api.js')");
  });

  it('ships the shared MCP tool definitions where routes/mcp.js imports them', async () => {
    const dockerfile = await readFile(path.resolve(process.cwd(), 'Dockerfile'), 'utf-8');
    const route = await readFile(path.resolve(process.cwd(), 'routes/mcp.js'), 'utf-8');

    // /app/routes/../../mcp-server resolves to /mcp-server in the image.
    expect(route).toContain("from '../../mcp-server/src/register.js'");
    expect(dockerfile).toContain('COPY mcp-server/package.json /mcp-server/package.json');
    expect(dockerfile).toContain('COPY mcp-server/src/ /mcp-server/src/');
    expect(dockerfile).toContain("import('/mcp-server/src/register.js')");
  });
});
