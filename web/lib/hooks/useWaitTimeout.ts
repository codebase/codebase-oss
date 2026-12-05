import { useEffect, useState } from 'react';

/**
 * True once `waiting` has stayed true for `ms` without interruption. A load
 * that never resolves (dropped socket, blocked origin) otherwise leaves a
 * skeleton on screen forever with nothing to click.
 */
export function useWaitTimeout(waiting: boolean, ms: number): boolean {
  const [expiredAt, setExpiredAt] = useState<number | null>(null);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setExpiredAt(Date.now()), ms);
    return () => {
      clearTimeout(timer);
      // A later wait gets its own full allowance.
      setExpiredAt(null);
    };
  }, [waiting, ms]);

  return waiting && expiredAt !== null;
}
