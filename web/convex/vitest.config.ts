import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["convex/tests/**/*.test.ts"],
    testTimeout: 15000,
    // convex-test's dist ships a raw `import.meta.glob("../../../convex/**/*.*s")`
    // call that expects vite to transform it at load time. vitest skips
    // node_modules transforms by default, so we have to opt convex-test in.
    // Without this, every test that calls `convexTest({ schema })` fails
    // with "(intermediate value).glob is not a function".
    server: {
      deps: {
        inline: ["convex-test"],
      },
    },
  },
});
