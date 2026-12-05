/**
 * The Vercel/Netlify OAuth callback lands on the project URL with
 * `?deploy=<provider>-connected` (or an oauth-* failure). Until now nothing
 * read it: the user connected an account and saw the same screen with no
 * acknowledgement (product audit B1). Pure so it is testable without React.
 */
export type DeployReturnNotice = {
  color: 'green' | 'yellow' | 'red';
  title: string;
  message: string;
};

const PROVIDER_LABEL: Record<string, string> = { vercel: 'Vercel', netlify: 'Netlify' };

export function describeDeployReturn(params: URLSearchParams): DeployReturnNotice | null {
  const value = params.get('deploy');
  if (!value) return null;
  const provider = PROVIDER_LABEL[params.get('provider') || ''] || PROVIDER_LABEL[value.replace(/-connected$/, '')] || 'The provider';
  if (value.endsWith('-connected')) {
    return { color: 'green', title: `${provider} connected`, message: 'Open Deploy and pick it to publish this build.' };
  }
  if (value === 'oauth-denied') {
    return { color: 'yellow', title: `${provider} not connected`, message: 'You cancelled the authorization. Try Deploy again when you are ready.' };
  }
  if (value === 'oauth-failed' || value === 'oauth-error') {
    return { color: 'red', title: `${provider} connection failed`, message: 'Something went wrong on the way back. Try connecting again.' };
  }
  return null;
}

/** Remove the one-shot deploy params so a reload does not repeat the notice. */
export function stripDeployReturn(params: URLSearchParams): string {
  const next = new URLSearchParams(params.toString());
  next.delete('deploy');
  next.delete('provider');
  const qs = next.toString();
  return qs ? `?${qs}` : '';
}
