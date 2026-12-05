import { defineConfig } from 'vitest/config'
import path from 'path'

export default defineConfig({
  // tsconfig.json sets jsx: 'preserve' for Next.js, which leaves <JSX/> nodes
  // unparseable by vitest's oxc transformer. Force the automatic JSX runtime
  // here so .tsx files import and render in tests without needing
  // @vitejs/plugin-react.
  oxc: {
    jsx: { runtime: 'automatic' },
  },
  test: {
    globals: true,
    // Default to 'node' for pure function tests (fast, no DOM overhead).
    // Individual test files can opt into jsdom via docblock:
    //   // @vitest-environment jsdom
    environment: 'node',
    include: [
      'lib/**/*.test.{ts,tsx}',
      'app/**/*.test.{ts,tsx}',
      'components/**/*.test.{ts,tsx}',
      'i18n/**/*.test.{ts,tsx}',
    ],
    exclude: ['convex/tests/**', 'backend/**', 'cypress/**', 'node_modules/**'],
    setupFiles: ['./test.setup.ts'],
    testTimeout: 10000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'lcov', 'html'],
      // Start at lower thresholds until test coverage ramps up
      thresholds: { statements: 40, branches: 35, functions: 40, lines: 40 },
      exclude: ['node_modules', '.next', 'cypress', '**/*.d.ts', 'convex/**', 'backend/**'],
    },
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
})
