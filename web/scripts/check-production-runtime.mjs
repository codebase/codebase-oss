import { createRequire } from 'node:module';

const frontendRequire = createRequire(new URL('../package.json', import.meta.url));
const backendRequire = createRequire(new URL('../backend/package.json', import.meta.url));

const required = [
  ['frontend', frontendRequire, '@next/bundle-analyzer'],
  ['frontend', frontendRequire, 'yaml'],
  ['backend', backendRequire, 'yaml'],
];

for (const [surface, requireFrom, dependency] of required) {
  try {
    requireFrom.resolve(dependency);
  } catch {
    throw new Error(`${surface} production dependency is missing: ${dependency}`);
  }
}

console.log('Production runtime dependencies resolved.');
