type OAuthIdentity = {
  email?: string | null;
  provider?: string | null;
  providerAccountId?: string | null;
  subject?: string | null;
};

export function resolveOAuthExternalId(identity: OAuthIdentity): string | null {
  const email = identity.email?.trim();
  if (email) return email;

  const provider = identity.provider?.trim();
  const accountId = identity.providerAccountId?.trim() || identity.subject?.trim();
  if (!accountId) return null;
  return provider ? `${provider}:${accountId}` : accountId;
}

type EmailVerificationInput = {
  provider?: string | null;
  email?: string | null;
  profile?: Record<string, unknown> | null;
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
};

// Identity is keyed on the provider email, so an unverified email would let
// anyone who types a victim's address at the provider sign in as the victim.
// Only accept an email the provider says it has verified; fail closed.
export async function isOAuthEmailVerified(input: EmailVerificationInput): Promise<boolean> {
  const email = input.email?.trim().toLowerCase();
  if (!email) return true;
  const profile = input.profile ?? {};
  switch (input.provider) {
    case 'google':
      return profile.email_verified === true;
    case 'discord':
      return profile.verified === true;
    case 'github': {
      if (!input.accessToken) return false;
      try {
        const res = await (input.fetchImpl ?? fetch)('https://api.github.com/user/emails', {
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
            'User-Agent': 'codebase-auth',
            Accept: 'application/vnd.github+json',
          },
        });
        if (!res.ok) return false;
        const emails = (await res.json()) as Array<{ email?: unknown; verified?: unknown }>;
        return Array.isArray(emails) && emails.some((entry) =>
          typeof entry?.email === 'string'
          && entry.email.trim().toLowerCase() === email
          && entry.verified === true);
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}
