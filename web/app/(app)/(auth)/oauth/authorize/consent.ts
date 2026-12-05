/**
 * Pure helpers for the MCP connector consent page (/oauth/authorize).
 * The backend (routes/mcpOauth.js) validates the request and owns every
 * decision; this only shapes what the owner sees and sends.
 */

export type ConnectRequest = {
  client_id: string;
  client_name: string;
  redirect_uri: string;
  redirect_host: string;
  resource: string;
  scopes: string[];
  permissions: string[];
  consent_token: string;
};

// 1 credit = $0.001. What a build costs is measured on /models; no count claims here.
export const BUDGET_OPTIONS = [
  { value: '1000', label: '1,000 credits' },
  { value: '5000', label: '5,000 credits' },
  { value: '20000', label: '20,000 credits' },
  { value: 'none', label: 'No limit beyond my balance' },
] as const;

export const DEFAULT_BUDGET = '5000';

/** The consent POST's budget_credits for a chosen option. */
export function budgetCreditsFor(option: string): number | null {
  if (option === 'none') return null;
  const value = Number(option);
  return Number.isInteger(value) && value >= 0 ? value : Number(DEFAULT_BUDGET);
}

// The OAuth authorization request parameters the backend validates. Anything
// else in the query string is not forwarded.
const FORWARDED = [
  'response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'scope', 'state', 'resource',
];

/** The backend URL that validates this authorization request. */
export function connectUrl(backendBase: string, search: URLSearchParams): string {
  const params = new URLSearchParams();
  for (const key of FORWARDED) {
    const value = search.get(key);
    if (value !== null) params.set(key, value);
  }
  return `${backendBase.replace(/\/+$/, '')}/oauth/connect?${params.toString()}`;
}

/**
 * Only follow a redirect the backend built from the registered redirect_uri
 * of the client being approved; never anything else.
 */
export function safeRedirect(redirectTo: unknown, request: Pick<ConnectRequest, 'redirect_uri'>): string | null {
  if (typeof redirectTo !== 'string') return null;
  try {
    const target = new URL(redirectTo);
    const registered = new URL(request.redirect_uri);
    const same = target.origin === registered.origin && target.pathname === registered.pathname;
    return same && (target.protocol === 'https:' || target.protocol === 'http:') ? target.toString() : null;
  } catch {
    return null;
  }
}
