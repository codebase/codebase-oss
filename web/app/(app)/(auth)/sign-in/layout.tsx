import { buildAuthRouteMetadata } from '@/lib/seo/authRouteMetadata';

export const metadata = buildAuthRouteMetadata({
  title: 'Sign In',
  description: 'Sign in to your Codebase account to access your workspace.',
  pathname: '/sign-in',
});

export default function SignInLayout({ children }: { children: React.ReactNode }) {
  return children;
}
