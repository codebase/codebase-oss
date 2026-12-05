import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const packageRoot = path.join(
  webRoot,
  'node_modules',
  '@scalar',
  'api-reference',
);
const packageJson = JSON.parse(
  await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
);
const source = path.join(packageRoot, 'dist', 'browser', 'standalone.js');
const outputDirectory = path.join(webRoot, 'public', 'vendor', 'scalar');
const output = path.join(
  outputDirectory,
  `standalone-${packageJson.version}.js`,
);

await mkdir(outputDirectory, { recursive: true });
await copyFile(source, output);

console.log(
  `Prepared @scalar/api-reference ${packageJson.version} at ${path.relative(webRoot, output)}`,
);
