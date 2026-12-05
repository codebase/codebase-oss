// @vitest-environment jsdom

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ready = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("@farcaster/miniapp-sdk", () => ({
  sdk: { actions: { ready } },
}));

import { FarcasterMiniAppBridge } from "./FarcasterMiniAppBridge";

afterEach(() => {
  cleanup();
  ready.mockClear();
  window.history.replaceState({}, "", "/");
});

describe("Farcaster Mini App bridge", () => {
  it("stays dormant on the standard web app", async () => {
    render(<FarcasterMiniAppBridge />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ready).not.toHaveBeenCalled();
  });

  it("signals readiness for a developer-tool preview", async () => {
    window.history.replaceState({}, "", "/base-builder?miniApp=true");
    render(<FarcasterMiniAppBridge />);
    await waitFor(() => expect(ready).toHaveBeenCalledOnce());
  });
});
