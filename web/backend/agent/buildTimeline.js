/**
 * Per-build phase timing.
 *
 * Keep this helper pure so tests can use deterministic clocks.
 */

export function createBuildTimeline({ now = Date.now, baseMeta = {} } = {}) {
  const phases = [];

  function normalizeMeta(meta = {}) {
    return Object.fromEntries(
      Object.entries({ ...baseMeta, ...meta }).filter(([, value]) => value !== undefined),
    );
  }

  return {
    start(phase, meta = {}) {
      const startedAt = now();
      const phaseMeta = normalizeMeta(meta);
      let ended = false;

      return (endMeta = {}) => {
        if (ended) return phases[phases.length - 1] || null;
        ended = true;
        const endedAt = now();
        const record = {
          phase,
          startedAt,
          endedAt,
          durationMs: Math.max(0, endedAt - startedAt),
          ...phaseMeta,
          ...normalizeMeta(endMeta),
        };
        phases.push(record);
        return record;
      };
    },

    mark(phase, meta = {}) {
      const timestamp = now();
      const record = {
        phase,
        startedAt: timestamp,
        endedAt: timestamp,
        durationMs: 0,
        ...normalizeMeta(meta),
      };
      phases.push(record);
      return record;
    },

    snapshot() {
      return phases.map((phase) => ({ ...phase }));
    },
  };
}
