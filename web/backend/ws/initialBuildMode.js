export const DIRECT_INITIAL_BUILD_MODE = 'direct';

/**
 * Easy Mode and Quick Build are explicit build surfaces. Their old flow asked
 * a generated preference question and then answered it automatically, which
 * added latency without collecting a user decision.
 */
export function isDirectInitialBuildRequest(parsed) {
  return parsed?.initialBuildMode === DIRECT_INITIAL_BUILD_MODE;
}
