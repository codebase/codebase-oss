/**
 * Source scanning primitives shared by the deterministic repairs: walking a
 * project's JS/TS sources and locating balanced calls, arrays and top-level
 * object keys in source text without a full parse.
 */
import path from 'path';
import { promises as fs } from 'fs';

export const SOURCE_EXT_RE = /\.(?:js|jsx|ts|tsx)$/i;

export const SOURCE_SKIP_DIRS = new Set(['.git', '.next', '.turbo', 'build', 'dist', 'node_modules', 'out']);

export async function collectSourceFiles(projectDir) {
  const files = [];
  const walk = async (dir) => {
    if (files.length >= 2_000) return;
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (files.length >= 2_000) break;
      if (SOURCE_SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name)) files.push(full);
    }
  };

  for (const root of ['app', 'src', 'components', 'lib', 'pages', 'apps', 'packages']) {
    await walk(path.join(projectDir, root));
  }
  return files;
}

export function matchingCallClose(source, openIndex) {
  let depth = 1;
  let quote = '';
  let escaped = false;
  for (let index = openIndex + 1; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function maskJsTriviaForCallSearch(source) {
  let output = '';
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      lineComment = char !== '\n';
      output += char === '\n' ? '\n' : ' ';
    } else if (blockComment) {
      if (char === '*' && next === '/') {
        output += '  ';
        index += 1;
        blockComment = false;
      } else {
        output += char === '\n' ? '\n' : ' ';
      }
    } else if (quote) {
      output += char === '\n' ? '\n' : ' ';
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
    } else if (char === '/' && next === '/') {
      output += '  ';
      index += 1;
      lineComment = true;
    } else if (char === '/' && next === '*') {
      output += '  ';
      index += 1;
      blockComment = true;
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
      output += ' ';
    } else {
      output += char;
    }
  }
  return output;
}

export function splitTopLevelCommaSegments(source) {
  const segments = [];
  let start = 0;
  let quote = '';
  let escaped = false;
  let round = 0;
  let square = 0;
  let curly = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '(') round += 1;
    else if (char === ')') round -= 1;
    else if (char === '[') square += 1;
    else if (char === ']') square -= 1;
    else if (char === '{') curly += 1;
    else if (char === '}') curly -= 1;
    else if (char === ',' && round === 0 && square === 0 && curly === 0) {
      segments.push(source.slice(start, index));
      start = index + 1;
    }
    if (round < 0 || square < 0 || curly < 0) return null;
  }
  if (quote || round !== 0 || square !== 0 || curly !== 0) return null;
  segments.push(source.slice(start));
  return segments;
}

export function matchingSquareClose(source, openIndex) {
  let depth = 1;
  let quote = '';
  let escaped = false;
  for (let index = openIndex + 1; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function removeTopLevelObjectKey(component, key) {
  const leading = component.match(/^\s*/)?.[0] || '';
  const trailing = component.match(/\s*$/)?.[0] || '';
  const trimmed = component.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return component;
  const body = trimmed.slice(1, -1);
  const properties = splitTopLevelCommaSegments(body);
  if (!properties) return component;
  const keyPattern = new RegExp(`^\\s*(?:${key}|["']${key}["'])\\s*:`);
  const matching = properties.filter((property) => keyPattern.test(property));
  if (matching.length !== 1) return component;
  const kept = properties.filter((property) => !keyPattern.test(property));
  const bodyLeading = body.match(/^\s*/)?.[0] || '';
  const bodyTrailing = body.match(/\s*$/)?.[0] || '';
  const keptBody = kept.join(',').trim();
  return `${leading}{${bodyLeading}${keptBody}${bodyTrailing}}${trailing}`;
}

export function topLevelObjectKeyMatch(component, key) {
  const trimmed = String(component || '').trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  const properties = splitTopLevelCommaSegments(trimmed.slice(1, -1));
  if (!properties) return null;
  const keyPattern = new RegExp(`^(\\s*)(?:${key}|["']${key}["'])(\\s*:\\s*)([\\s\\S]+?)(\\s*)$`);
  const matches = properties
    .map((property, index) => ({ index, match: property.match(keyPattern) }))
    .filter(({ match }) => Boolean(match));
  return matches.length === 1 ? { properties, ...matches[0] } : null;
}
