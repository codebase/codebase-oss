export const dynamic = 'force-static';

const BODY = `// Codebase does not register a service worker.
// This no-op endpoint prevents stale browser checks from compiling Next's not-found route.
`;

export function GET() {
  return new Response(BODY, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
