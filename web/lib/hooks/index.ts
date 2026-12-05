// Shared hooks — canonical location for all app-wide React hooks.
// Route-specific hooks (e.g. app/workspace/hooks/) stay colocated with their route.

export { useConvexUser } from './useConvexUser';

export { useWorkspace } from './useWorkspace';

export { useFavorites } from './useFavorites';

export { useRecentChats } from './useRecentChats';

export { useBreakpoint } from './useBreakpoint';
export type { Breakpoint, BreakpointState } from './useBreakpoint';

export { useMobileTab } from './useMobileTab';
export type { MobileTab } from './useMobileTab';

