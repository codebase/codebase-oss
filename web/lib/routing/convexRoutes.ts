/**
 * Routes that mount a Convex client.
 *
 * Every route under `app/(app)/(shell)/` belongs here, because the shell layout
 * renders AppLayout and AppLayout calls `useQuery` unconditionally. Omitting one
 * does not fail the build or any type check — the page just throws "Could not
 * find Convex client!" the moment a user opens it. `convexRoutes.test.ts` derives
 * the shell routes from disk and fails if one is missing.
 */
const CONVEX_ROUTE_PREFIXES = [
  '/admin',
  '/chat',
  '/checkout',
  '/create',
  '/frameworks',
  '/gallery',
  '/pricing',
  '/projects',
  '/settings',
  '/skills',
  '/templates',
  '/workspace',
];

const CONVEX_ROUTES = new Set([
  '/referrals',
  // Invite gating (InviteCodeGate/useIsInviteOnly) queries launch mode on
  // the auth pages, so they need a mounted Convex client.
  '/login',
  '/sign-up',
]);

export function routeNeedsConvex(pathname: string | null | undefined): boolean {
  const path = pathname || '/';
  if (CONVEX_ROUTES.has(path)) return true;
  return CONVEX_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
