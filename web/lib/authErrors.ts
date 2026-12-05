// Sign-in failure routing and copy. Every auth failure lands on /login with
// a machine-readable `error` (NextAuth code) or `invite` (admission result),
// and /login turns that into a sentence a first-time visitor can act on.

export const INVITE_FAILURE_STATES = [
  'invite_required',
  'invite_invalid',
  'invite_used',
  'admission_unavailable',
  'email_unverified',
] as const;

export type InviteFailureState = (typeof INVITE_FAILURE_STATES)[number];

function isInviteFailureState(value: string): value is InviteFailureState {
  return (INVITE_FAILURE_STATES as readonly string[]).includes(value);
}

function safeInternalPath(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    ? value
    : null;
}

export function inviteFailurePath(reason: string, returnPath?: string | null): string {
  const invite = isInviteFailureState(reason) ? reason : 'admission_unavailable';
  const params = new URLSearchParams({ invite });
  const redirect = safeInternalPath(returnPath);
  if (redirect) params.set('redirect', redirect);
  return `/login?${params.toString()}`;
}

type RawParam = string | string[] | undefined;

function first(value: RawParam): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// /sign-in is NextAuth's configured sign-in and error page; it only forwards
// to /login. Keep the params /login understands and drop anything else.
export function loginForwardPath(params: {
  redirect?: RawParam;
  error?: RawParam;
  invite?: RawParam;
}): string {
  const out = new URLSearchParams();
  const redirect = safeInternalPath(first(params.redirect));
  if (redirect) out.set('redirect', redirect);
  const error = first(params.error);
  if (error && /^[A-Za-z]{1,64}$/.test(error)) out.set('error', error);
  const invite = first(params.invite);
  if (invite && isInviteFailureState(invite)) out.set('invite', invite);
  const query = out.toString();
  return query ? `/login?${query}` : '/login';
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  OAuthAccountNotLinked:
    'That email is already linked to a different sign-in method. Use the provider you first signed in with.',
  AccessDenied: 'Sign-in was declined. Try again, or pick a different provider.',
  Verification: 'That sign-in link has expired or was already used. Start again below.',
  Configuration: 'Sign-in is temporarily unavailable on our side. Please try again in a few minutes.',
  OAuthCallbackError: 'The provider did not finish signing you in. Please try again.',
  OAuthSignInError: 'We could not start sign-in with that provider. Please try again.',
  CallbackRouteError: 'The provider did not finish signing you in. Please try again.',
};

const DEFAULT_AUTH_ERROR = 'Sign-in did not complete. Please try again.';

const INVITE_MESSAGES: Record<InviteFailureState, string> = {
  invite_required: 'Codebase is invite-only right now. Enter your invite code to create an account.',
  invite_invalid: 'That invite code is not valid. Check it and try again.',
  invite_used: 'That invite code has already been used. Ask for a new one to create an account.',
  admission_unavailable: 'We could not finish creating your account. Please try again in a moment.',
  email_unverified: 'That provider has not verified your email address. Verify it with the provider, then sign in again.',
};

export function describeAuthFailure(
  error: string | null | undefined,
  invite: string | null | undefined,
): string | null {
  if (invite) {
    return isInviteFailureState(invite) ? INVITE_MESSAGES[invite] : INVITE_MESSAGES.admission_unavailable;
  }
  if (error) return AUTH_ERROR_MESSAGES[error] ?? DEFAULT_AUTH_ERROR;
  return null;
}
