import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { useActiveBuildHydrated } from './activeBuildStore';

function HydrationProbe() {
  return <span>{useActiveBuildHydrated() ? 'hydrated' : 'pending'}</span>;
}

describe('active build persistence', () => {
  it('renders the server-compatible state when browser storage is unavailable', () => {
    expect(renderToString(<HydrationProbe />)).toContain('pending');
  });
});
