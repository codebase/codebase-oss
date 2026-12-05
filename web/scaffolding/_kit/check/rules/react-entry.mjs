// @ts-check
/**
 * react-entry — the React + Vite scaffold keeps its two load-bearing files:
 * src/App.tsx (the component index.html ends up rendering) and src/main.tsx
 * (the Vite entry that mounts it).
 */

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function reactEntry(ctx) {
  if (!ctx.exists('src/App.tsx')) ctx.error('missing-react-app', 'React scaffold must keep src/App.tsx.', 'src/App.tsx');
  if (!ctx.exists('src/main.tsx')) ctx.error('missing-react-entry', 'React scaffold must keep src/main.tsx.', 'src/main.tsx');
}
