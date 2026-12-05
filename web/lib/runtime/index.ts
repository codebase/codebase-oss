export type { Runtime, Platform } from './detect';
export { getRuntime, getPlatform, isNative, isTauri } from './detect';

export type { RuntimeEvent, RuntimeEventHandler } from './native-bridge';
export { onRuntimeEvent, emitToShell } from './native-bridge';
