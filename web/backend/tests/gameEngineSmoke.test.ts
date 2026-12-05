import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { smokePreviewInBrowser } from '../agent/previewSmokeTest.js';

const enginePath = new URL('../../scaffolding/scaffold-game/vendor/kaplay.js', import.meta.url);
const scripts: Record<string, string> = {
  '/load-crash': `k.onDraw(() => k.drawPolygon({ points: [k.vec2(0), k.vec2(40, 0), k.vec2(20, 40)] }));`,
  '/interaction-crash': `k.onKeyPress('space', () => k.onDraw(() => k.drawPolygon({ points: [] })));`,
  '/healthy': `console.error('Validation failed: choose a pilot name');`,
};

describe('real KAPLAY completion QA', () => {
  let server: ReturnType<typeof createServer>;
  let origin: string;

  beforeAll(async () => {
    const engine = await readFile(enginePath);
    server = createServer((req, res) => {
      if (req.url === '/vendor/kaplay.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(engine);
        return;
      }
      const script = scripts[req.url || ''];
      if (!script) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html>
        <html><head><title>Neon QA</title><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{display:block}</style></head><body>
        <script src="/vendor/kaplay.js"></script><script>
          const k = window.kaplay({ background: [6, 8, 20], maxFPS: 30 });
          k.add([k.rect(40, 40), k.pos(200, 200), k.color(34, 211, 238)]);
          ${script}
        </script></body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
  });

  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it.each(['/load-crash', '/interaction-crash'])('blocks an engine-caught drawing exception at %s', async (route) => {
    const result = await smokePreviewInBrowser({
      url: origin + route,
      expectedCapabilities: ['game'],
      auditProfile: 'delivery',
      maxRoutes: 1,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('browser-engine-crash');
    expect(result.evidence).toContain('drawPolygon() requires property "pts"');
  }, 30_000);

  it('does not turn ordinary game validation logging into a crash', async () => {
    const result = await smokePreviewInBrowser({
      url: origin + '/healthy',
      expectedCapabilities: ['game'],
      auditProfile: 'delivery',
      maxRoutes: 1,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'browser-console-error' }),
    ]));
  }, 30_000);
});
