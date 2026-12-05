import { describe, expect, it } from 'vitest';
import { describeDeployReturn, stripDeployReturn } from './deployReturn';

describe('deploy OAuth return (product audit B1)', () => {
  it('acknowledges a connected provider', () => {
    expect(describeDeployReturn(new URLSearchParams('deploy=vercel-connected'))).toMatchObject({ color: 'green', title: 'Vercel connected' });
    expect(describeDeployReturn(new URLSearchParams('deploy=netlify-connected'))).toMatchObject({ title: 'Netlify connected' });
  });

  it('explains a cancelled or failed authorization', () => {
    expect(describeDeployReturn(new URLSearchParams('deploy=oauth-denied&provider=vercel'))).toMatchObject({ color: 'yellow', title: 'Vercel not connected' });
    expect(describeDeployReturn(new URLSearchParams('deploy=oauth-failed&provider=netlify'))).toMatchObject({ color: 'red' });
    expect(describeDeployReturn(new URLSearchParams('deploy=oauth-error&provider=netlify'))).toMatchObject({ color: 'red' });
  });

  it('is silent for anything else and strips only its own params', () => {
    expect(describeDeployReturn(new URLSearchParams('create=1'))).toBeNull();
    expect(describeDeployReturn(new URLSearchParams('deploy=whatever'))).toBeNull();
    expect(stripDeployReturn(new URLSearchParams('deploy=vercel-connected&create=1'))).toBe('?create=1');
    expect(stripDeployReturn(new URLSearchParams('deploy=oauth-denied&provider=vercel'))).toBe('');
  });
});
