/// <reference types="vite/client" />

/**
 * Convex test setup — exports modules via import.meta.glob so that
 * convex-test can load function modules without requiring dynamic glob
 * at runtime (which only works in Vite's transform context).
 *
 * Usage in tests:
 *   import { modules } from "./test.setup";
 *   const t = convexTest(schema, modules);
 */
export const modules = import.meta.glob("../**/*.*s");
