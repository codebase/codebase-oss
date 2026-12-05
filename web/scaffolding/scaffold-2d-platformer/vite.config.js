import { defineConfig } from 'vite';

// base:'./' makes dist/ portable — the preview serves it from a nested path,
// and absolute /assets URLs 404 there.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2022',
    // three + cannon-es is ~700 KB raw; that is expected for this tier and
    // gzips to well under 200 KB. Silence the default 500 KB nag so a real
    // regression is visible instead of drowned out.
    chunkSizeWarningLimit: 1600,
  },
});
