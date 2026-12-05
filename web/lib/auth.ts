import NextAuth from 'next-auth';
import { cookies } from 'next/headers';
import { authorizeConvexUser } from './ensureConvexUser';
import { isOAuthEmailVerified, resolveOAuthExternalId } from './authIdentity';
import { resolveSameOriginPath, resolveSignInRedirect } from './authRedirect';
import { buildConfiguredOAuthProviders } from './authProviders';
import { getBackendHttpBase } from './backend';
import { inviteFailurePath } from './authErrors';

const INVITE_CODE_COOKIE = 'codebase-invite-code';

function authReturnPath(cookieStore: Awaited<ReturnType<typeof cookies>>): string | null {
  const callbackUrl =
    cookieStore.get('__Secure-authjs.callback-url')?.value ||
    cookieStore.get('authjs.callback-url')?.value;
  const baseUrl =
    process.env.AUTH_URL ||
    process.env.NEXTAUTH_URL ||
    process.env.NEXT_PUBLIC_APP_URL;
  return resolveSameOriginPath(callbackUrl, baseUrl);
}

// Fire-and-forget: ask the Express backend to send the one-time founder
// welcome email. The backend dedupes per user (Redis SETNX) and no-ops when
// EMAIL_ENABLED is off, so calling on every sign-in is safe. Guarded by the
// auth secret both runtimes share; a mail failure must never affect sign-in.
function triggerWelcomeEmail(input: { externalId: string; email?: string | null; name?: string | null }) {
  const secret =
    process.env.INTERNAL_EMAIL_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET;
  if (!secret) return;
  fetch(`${getBackendHttpBase()}/email/welcome`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-auth': secret },
    body: JSON.stringify({
      externalId: input.externalId,
      email: input.email ?? undefined,
      name: input.name ?? undefined,
    }),
  }).catch((err) => console.error('[auth] welcome email trigger failed', err));
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  trustHost: true,
  providers: buildConfiguredOAuthProviders(),
  pages: {
    signIn: '/sign-in',
    // Forwarded to /login, which explains the error code in plain words.
    error: '/sign-in',
  },
  events: {
    async signIn({ user, account, profile }) {
      const externalId = resolveOAuthExternalId({
        email: user.email,
        provider: account?.provider,
        providerAccountId: account?.providerAccountId,
        subject: (profile as { sub?: string } | null)?.sub,
      });
      if (!externalId) return;
      triggerWelcomeEmail({ externalId, email: user.email, name: user.name });
    },
  },
  callbacks: {
    async signIn({ user, account, profile }) {
      // Admission and user provisioning are one atomic Convex mutation. The
      // invite cookie is only a transport across the OAuth redirect; the
      // server revalidates and consumes the code before issuing a session.
      let returnPath: string | null = null;
      try {
        const cookieStore = await cookies();
        const inviteCode = cookieStore.get(INVITE_CODE_COOKIE)?.value;
        returnPath = authReturnPath(cookieStore);
        const emailVerified = await isOAuthEmailVerified({
          provider: account?.provider,
          email: user?.email,
          profile: profile as Record<string, unknown> | null,
          accessToken: account?.access_token,
        });
        if (!emailVerified) return inviteFailurePath('email_unverified', returnPath);
        const admission = await authorizeConvexUser({
          externalId: resolveOAuthExternalId({
            email: user?.email,
            provider: account?.provider,
            providerAccountId: account?.providerAccountId,
            subject: (profile as { sub?: string } | null)?.sub,
          }),
          name: user?.name,
          email: user?.email,
          image: user?.image,
        }, inviteCode);
        if (!admission.allowed) return inviteFailurePath(admission.reason, returnPath);
        if (inviteCode) cookieStore.delete(INVITE_CODE_COOKIE);
        return true;
      } catch (err) {
        console.error('[auth] sign-in admission failed:', err);
        return inviteFailurePath('admission_unavailable', returnPath);
      }
    },
    async jwt({ token, account, profile }) {
      if (account) {
        token.provider = account.provider;
        // Use provider's account ID for stable identity
        token.providerAccountId = account.providerAccountId;
      }
      if (profile) {
        token.name = profile.name;
        token.email = profile.email;
        token.picture = (profile as Record<string, unknown>).picture as string || (profile as Record<string, unknown>).avatar_url as string || undefined;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        // Use email as stable user ID — consistent across sessions and providers
        // Falls back to provider account ID, then JWT sub as last resort
        session.user.id = resolveOAuthExternalId({
          email: token.email as string | undefined,
          provider: token.provider as string | undefined,
          providerAccountId: token.providerAccountId as string | undefined,
          subject: token.sub,
        }) || token.sub!;
        (session.user as unknown as Record<string, unknown>).provider = token.provider;
      }
      return session;
    },
    async redirect({ url, baseUrl }) {
      return resolveSignInRedirect(url, baseUrl);
    },
  },
  session: {
    strategy: 'jwt',
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  // Explicit cookie attributes — relying on framework defaults leaves us
  // exposed to silent weakening across NextAuth minor versions. The
  // __Secure- prefix makes the cookie undeliverable without `secure: true`,
  // so a misconfig that drops Secure also breaks logins (fail-loud).
  cookies: {
    sessionToken: {
      name: process.env.NODE_ENV === 'production'
        ? '__Secure-next-auth.session-token'
        : 'next-auth.session-token',
      options: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
      },
    },
  },
});
