import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';

const root = resolve(__dirname);
const outDir = resolve(root, 'dist');

export default defineConfig({
  root,
  publicDir: resolve(root, 'public'),
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        popup: resolve(root, 'src/popup/popup.html'),
        sidepanel: resolve(root, 'src/sidepanel/sidepanel.html'),
        options: resolve(root, 'src/options/options.html'),
        background: resolve(root, 'src/background.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'copy-manifest',
      closeBundle() {
        mkdirSync(outDir, { recursive: true });
        const src = resolve(root, 'manifest.json');
        if (existsSync(src)) copyFileSync(src, resolve(outDir, 'manifest.json'));
      },
    },
  ],
});
