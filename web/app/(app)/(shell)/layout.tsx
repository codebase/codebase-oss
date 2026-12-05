import { AppLayout } from '@/components/layout/AppLayout';

/**
 * The application shell — sidebar, header, and the persistent "current build"
 * chip — for every route that renders inside it.
 *
 * This is a route group, so it adds a layout level without changing any URL:
 * `(shell)/projects` is still `/projects`. It exists because a Next.js parent
 * layout always wraps its children with no way to opt out, and three areas
 * legitimately need a different chrome — `admin` has AdminShell, `(auth)` is a
 * centered card, and `workspace` is full-screen. Those stay outside this group
 * rather than being special-cased inside it.
 *
 * Pages must NOT render <AppLayout> themselves; mounting it twice nests a
 * second sidebar and header. The shell lives here and only here.
 */
export default function ShellLayout({ children }: { children: React.ReactNode }) {
  return <AppLayout>{children}</AppLayout>;
}
