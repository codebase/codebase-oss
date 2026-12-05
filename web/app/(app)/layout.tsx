// Authenticated surfaces read session/convex at render time and cannot be
// statically generated. Pinning this at the group layout keeps marketing
// routes SSG-eligible. The Convex + tRPC providers themselves now live in
// the root layout so AppLayout can render on marketing routes too.
export const dynamic = 'force-dynamic';

export default function AppGroupLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
