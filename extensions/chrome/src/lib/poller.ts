// Cancelable async polling loop with exponential backoff on 429 / 5xx.
import { ApiError } from './client';

export type PollHandle = { stop: () => void };

export function poll(
  fn: () => Promise<void>,
  baseMs: number,
  onError?: (err: unknown) => void,
): PollHandle {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoff = baseMs;

  const tick = async () => {
    if (stopped) return;
    try {
      await fn();
      backoff = baseMs;
    } catch (err) {
      onError?.(err);
      if (err instanceof ApiError && (err.status === 429 || err.status >= 500)) {
        backoff = Math.min(backoff * 3, 45_000);
      }
    }
    if (!stopped) timer = setTimeout(tick, backoff);
  };

  void tick();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
