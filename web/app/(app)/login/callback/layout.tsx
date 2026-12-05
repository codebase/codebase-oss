import { buildAuthRouteMetadata } from '@/lib/seo/authRouteMetadata';

export const metadata = buildAuthRouteMetadata({
  title: 'Completing Login',
  description: 'Finish Codebase sign-in and return to your workspace or CLI.',
  pathname: '/login/callback',
});

export default function LegacyLoginCallbackLayout({ children }: { children: React.ReactNode }) {
  return children;
}
