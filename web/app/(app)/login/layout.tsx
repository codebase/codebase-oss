import { buildAuthRouteMetadata } from '@/lib/seo/authRouteMetadata';

export const metadata = buildAuthRouteMetadata({
  title: 'Log In',
  description: 'Sign in to Codebase or complete CLI OAuth authorization.',
  pathname: '/login',
});

export default function LegacyLoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
