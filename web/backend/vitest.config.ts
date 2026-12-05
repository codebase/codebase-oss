import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^\/convex(?=\/|$)/,
        replacement: fileURLToPath(new URL('../convex', import.meta.url)),
      },
    ],
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      // Thresholds track the current coverage floor with a small regression
      // cushion. Raise them as coverage improves. The backend is at ~44%
      // statements / 40% branches / 41% functions / 44% lines as of Phase 2;
      // these values catch real regressions without blocking every run.
      thresholds: { statements: 40, branches: 35, functions: 35, lines: 40 },
      exclude: [
        'node_modules',
        'dist',
        'generated-projects',
        '**/*.d.ts',
        'tests/**',
        'docker/**',
        'scripts/**',
      ],
    },
  },
});
