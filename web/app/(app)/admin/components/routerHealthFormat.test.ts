import { describe, expect, it } from "vitest";

import {
  ROUTER_WINDOW_REFRESH_MS,
  formatCountMap,
  formatInputCohortDetail,
  formatModelLatency,
  formatModelQa,
  formatRoutingReasons,
  routerWindowRefreshKey,
} from "./routerHealthFormat";

describe("routerWindowRefreshKey", () => {
  it("advances the query boundary once per minute", () => {
    expect(routerWindowRefreshKey(ROUTER_WINDOW_REFRESH_MS - 1)).toBe(0);
    expect(routerWindowRefreshKey(ROUTER_WINDOW_REFRESH_MS)).toBe(ROUTER_WINDOW_REFRESH_MS);
    expect(routerWindowRefreshKey((2 * ROUTER_WINDOW_REFRESH_MS) - 1)).toBe(ROUTER_WINDOW_REFRESH_MS);
  });
});

describe("model outcome formatting", () => {
  it("sorts only measured deterministic routing reasons", () => {
    expect(formatRoutingReasons({
      "routine-follow-up": 3,
      "bounded-react-repair": 1,
      "": 2,
      ignored: 0,
    })).toBe("bounded-react-repair 1 · routine-follow-up 3");
    expect(formatRoutingReasons({})).toBe("unmeasured");
    expect(formatCountMap({ d4f: 2, q27fp8: 1 })).toBe("d4f 2 · q27fp8 1");
  });

  it("reports measured QA without inventing a rate for missing outcomes", () => {
    expect(formatModelQa(3, 1)).toBe("3/4 pass");
    expect(formatModelQa(0, 0)).toBe("unmeasured");
    expect(formatModelQa(3, 1, false)).toBe("3 pass · 1 fail sampled");
    expect(formatModelQa(0, 0, false)).toBe("unmeasured sample");
  });

  it("hides per-model latency percentiles for a truncated window", () => {
    expect(formatModelLatency(750)).toBe("750ms");
    expect(formatModelLatency(61_000)).toBe("1.0m");
    expect(formatModelLatency(null)).toBe("unmeasured");
    expect(formatModelLatency(750, false)).toBe("partial sample");
  });
});

describe("formatInputCohortDetail", () => {
  const cohort = { total: 4, ok: 3, disagreements: 2 };

  it("shows rates only for an authoritative receipt window", () => {
    expect(formatInputCohortDetail(cohort, true)).toBe(
      "75.0% available - 2 disagreements",
    );
  });

  it("labels truncated windows as partial samples and hides rates", () => {
    const detail = formatInputCohortDetail(cohort, false);
    expect(detail).toBe("4 sampled - rates hidden");
    expect(detail).not.toContain("%");
    expect(detail).not.toContain("disagreement");
  });
});
