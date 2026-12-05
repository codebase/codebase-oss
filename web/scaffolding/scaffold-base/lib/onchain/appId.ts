import type { Hex } from "viem";

import { appIdFor } from "./kit";

/**
 * The `bytes32 appId` every base-kit write is namespaced by.
 *
 * Codebase injects NEXT_PUBLIC_APP_ID into previews and publishes as
 * keccak256 of the project id, so scores, posts and tips written from a
 * preview and from the live site land under one id. The value may also be
 * any string: it is hashed the same way the platform does it. Without the
 * variable (a bare `next dev`) the app still works under a local id; the
 * leaderboard then simply shows nothing shared.
 */
const RAW = (process.env.NEXT_PUBLIC_APP_ID || "").trim();
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export const APP_ID_SOURCE: "env" | "fallback" = RAW ? "env" : "fallback";

export const APP_ID: Hex = HEX32.test(RAW) ? (RAW.toLowerCase() as Hex) : appIdFor(RAW || "local-preview");
