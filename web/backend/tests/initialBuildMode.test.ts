import { describe, expect, it } from 'vitest';

import {
  DIRECT_INITIAL_BUILD_MODE,
  isDirectInitialBuildRequest,
} from '../ws/initialBuildMode.js';

describe('direct initial build mode', () => {
  it('accepts only the explicit direct contract', () => {
    expect(isDirectInitialBuildRequest({ initialBuildMode: DIRECT_INITIAL_BUILD_MODE })).toBe(true);
    expect(isDirectInitialBuildRequest({ initialBuildMode: 'advanced' })).toBe(false);
    expect(isDirectInitialBuildRequest({ initialBuildMode: true })).toBe(false);
    expect(isDirectInitialBuildRequest({})).toBe(false);
    expect(isDirectInitialBuildRequest(null)).toBe(false);
  });
});
