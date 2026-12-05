import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const projectRoot = process.cwd();
const nodeModulesPath = join(projectRoot, 'node_modules');
const widths = Array.from({ length: 32 }, (_, index) => (index + 1) * 8);
const externalFontCssHost = ['https://fo' + 'nts', 'google' + 'apis.com'].join('.');
const appkitFontImport = `      @import url('${externalFontCssHost}/css2?family=Inter:wght@400;500;600;700&display=swap');\n`;

function findPackageFiles(dir, predicate, files = []) {
  if (!existsSync(dir)) return files;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.bin') continue;
      findPackageFiles(path, predicate, files);
      continue;
    }

    if (entry.isFile() && predicate(path)) files.push(path);
  }

  return files;
}

function packagePath(path) {
  return path.split('/node_modules/').slice(1).join('/node_modules/');
}

function shouldPatch(path) {
  if (!existsSync(path)) return false;
  return readFileSync(path, 'utf8').includes('2n **');
}

function createEsm() {
  const lines = [
    '// Patched locally by scripts/patch-viem-turbopack-bigint.mjs.',
    '// Next/Turbopack 15.5 can lower BigInt exponentiation to Math.pow,',
    '// which throws at runtime. BigInt shifts preserve the same constants.',
    'const maxInt = (bits) => (1n << BigInt(bits - 1)) - 1n;',
    'const minInt = (bits) => -(1n << BigInt(bits - 1));',
    'const maxUint = (bits) => (1n << BigInt(bits)) - 1n;',
  ];

  for (const bits of widths) lines.push(`export const maxInt${bits} = maxInt(${bits});`);
  for (const bits of widths) lines.push(`export const minInt${bits} = minInt(${bits});`);
  for (const bits of widths) lines.push(`export const maxUint${bits} = maxUint(${bits});`);

  return `${lines.join('\n')}\n`;
}

function createCjs() {
  const lines = [
    '"use strict";',
    'Object.defineProperty(exports, "__esModule", { value: true });',
    '// Patched locally by scripts/patch-viem-turbopack-bigint.mjs.',
    'const maxInt = (bits) => (1n << BigInt(bits - 1)) - 1n;',
    'const minInt = (bits) => -(1n << BigInt(bits - 1));',
    'const maxUint = (bits) => (1n << BigInt(bits)) - 1n;',
  ];

  for (const bits of widths) lines.push(`exports.maxInt${bits} = maxInt(${bits});`);
  for (const bits of widths) lines.push(`exports.minInt${bits} = minInt(${bits});`);
  for (const bits of widths) lines.push(`exports.maxUint${bits} = maxUint(${bits});`);

  return `${lines.join('\n')}\n`;
}

function createOxEsm() {
  const lines = [
    '// Patched locally by scripts/patch-viem-turbopack-bigint.mjs.',
    '// Next/Turbopack 15.5 can lower BigInt exponentiation to Math.pow,',
    '// which throws at runtime. BigInt shifts preserve the same constants.',
    'export const arrayRegex = /^(.*)\\[([0-9]*)\\]$/;',
    'export const bytesRegex = /^bytes([1-9]|1[0-9]|2[0-9]|3[0-2])?$/;',
    'export const integerRegex = /^(u?int)(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?$/;',
    'const maxInt = (bits) => (1n << BigInt(bits - 1)) - 1n;',
    'const minInt = (bits) => -(1n << BigInt(bits - 1));',
    'const maxUint = (bits) => (1n << BigInt(bits)) - 1n;',
  ];

  for (const bits of widths) lines.push(`export const maxInt${bits} = maxInt(${bits});`);
  for (const bits of widths) lines.push(`export const minInt${bits} = minInt(${bits});`);
  for (const bits of widths) lines.push(`export const maxUint${bits} = maxUint(${bits});`);

  return `${lines.join('\n')}\n`;
}

function createOxCjs() {
  const lines = [
    '"use strict";',
    'Object.defineProperty(exports, "__esModule", { value: true });',
    '// Patched locally by scripts/patch-viem-turbopack-bigint.mjs.',
    'exports.arrayRegex = /^(.*)\\[([0-9]*)\\]$/;',
    'exports.bytesRegex = /^bytes([1-9]|1[0-9]|2[0-9]|3[0-2])?$/;',
    'exports.integerRegex = /^(u?int)(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?$/;',
    'const maxInt = (bits) => (1n << BigInt(bits - 1)) - 1n;',
    'const minInt = (bits) => -(1n << BigInt(bits - 1));',
    'const maxUint = (bits) => (1n << BigInt(bits)) - 1n;',
  ];

  for (const bits of widths) lines.push(`exports.maxInt${bits} = maxInt(${bits});`);
  for (const bits of widths) lines.push(`exports.minInt${bits} = minInt(${bits});`);
  for (const bits of widths) lines.push(`exports.maxUint${bits} = maxUint(${bits});`);

  return `${lines.join('\n')}\n`;
}

let patched = false;

const viemFiles = findPackageFiles(nodeModulesPath, (path) => {
  const normalized = packagePath(path);
  return normalized.endsWith('viem/_esm/constants/number.js')
    || normalized.endsWith('viem/_cjs/constants/number.js');
});

for (const file of viemFiles) {
  if (!shouldPatch(file)) continue;
  writeFileSync(file, file.includes('/_cjs/') ? createCjs() : createEsm());
  patched = true;
}

const oxFiles = findPackageFiles(nodeModulesPath, (path) => {
  const normalized = packagePath(path);
  return normalized.endsWith('ox/_esm/core/Solidity.js')
    || normalized.endsWith('ox/_cjs/core/Solidity.js');
});

for (const file of oxFiles) {
  if (!shouldPatch(file)) continue;
  writeFileSync(file, file.includes('/_cjs/') ? createOxCjs() : createOxEsm());
  patched = true;
}

const bigintExponentFiles = findPackageFiles(nodeModulesPath, (path) => {
  const normalized = packagePath(path);
  return path.endsWith('.js') && (
    normalized.includes('viem/')
    || normalized.includes('ox/')
  );
});

for (const file of bigintExponentFiles) {
  if (!shouldPatch(file)) continue;

  const source = readFileSync(file, 'utf8');
  const next = source
    .replace(/2n \*\* \(([^;\n]+?)\)/g, '(1n << ($1))')
    .replace(/2n \*\* ([0-9]+n)/g, '(1n << $1)');

  if (next !== source) {
    writeFileSync(file, next);
    patched = true;
  }
}

const appkitUiFiles = findPackageFiles(join(nodeModulesPath, '@reown', 'appkit-ui'), (path) => (
  path.endsWith('.js')
));

for (const file of appkitUiFiles) {
  const source = readFileSync(file, 'utf8');
  const next = source
    .replaceAll(appkitFontImport, '')
    .replaceAll(appkitFontImport.trim(), '');

  if (next !== source) {
    writeFileSync(file, next);
    patched = true;
  }
}

if (patched) {
  console.log('Patched dependency runtime compatibility issues.');
}
