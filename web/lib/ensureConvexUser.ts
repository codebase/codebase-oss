import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { internal } from '@/convex/_generated/api';

type OAuthProfile = {
  externalId?: string | null;
  name?: string | null;
  email?: string | null;
  image?: string | null;
};

export type SignInAdmission = {
  allowed: boolean;
  reason: string;
  isNew: boolean;
  inviteRedeemed: boolean;
  userId?: string;
};

export async function authorizeConvexUser(
  profile: OAuthProfile,
  inviteCode?: string,
): Promise<SignInAdmission> {
  const externalId = profile.externalId?.trim() || profile.email?.trim() || profile.name?.trim() || null;
  if (!externalId) {
    return { allowed: false, reason: 'identity_missing', isNew: true, inviteRedeemed: false };
  }

  // Server-side only (NextAuth signIn callback). users.getOrCreate is an
  // internalMutation, so this needs the admin key; prefer the direct
  // self-hosted URL over the public one.
  const url =
    process.env.CONVEX_SELF_HOSTED_URL ||
    process.env.NEXT_PUBLIC_CONVEX_URL ||
    process.env.CONVEX_URL;
  const adminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (!url || !adminKey) {
    throw new Error('Convex admission service is not configured');
  }

  const client = new ConvexHttpClient(url);
  (client as unknown as { setAdminAuth: (k: string) => void }).setAdminAuth(adminKey);
  return await client.mutation(
    internal.users.authorizeSignIn as unknown as FunctionReference<'mutation'>,
    {
      externalId,
      name: profile.name ?? undefined,
      email: profile.email ?? undefined,
      avatarUrl: profile.image ?? undefined,
      inviteCode: inviteCode?.trim() || undefined,
    },
  ) as SignInAdmission;
}
