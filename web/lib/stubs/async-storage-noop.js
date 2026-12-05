// Noop stub for @react-native-async-storage/async-storage.
// MetaMask SDK (pulled in via @wagmi/connectors → @rainbow-me/rainbowkit)
// declares this as an optional storage backend for React Native; on web it
// is unreachable code, but the bundler still has to resolve the import.
//
// Proxy-based so any property access — getItem, setItem, flushGetRequests,
// or anything else the SDK reaches for at runtime — returns a noop and
// can't throw "X is not a function" on us. The previous explicit-method
// version missed methods called only on the dev build.
const noopAsync = async () => null;
const handler = {
  get(_target, prop) {
    if (prop === '__esModule') return true;
    if (prop === 'default') return AsyncStorage;
    if (prop === Symbol.toPrimitive || prop === Symbol.toStringTag) return undefined;
    if (prop === 'getAllKeys' || prop === 'multiGet') return async () => [];
    return noopAsync;
  },
};
const AsyncStorage = new Proxy({}, handler);
export default AsyncStorage;
