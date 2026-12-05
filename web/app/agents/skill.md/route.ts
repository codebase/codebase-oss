import { SKILL_MD } from './skill';

// Agents fetch this with curl or a tool call; an hour of caching is plenty
// for a document that changes only when the API does.
export function GET(): Response {
  return new Response(SKILL_MD, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
