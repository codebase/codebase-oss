/**
 * Deterministic KAPLAY game repairs: engine API misuse the generated games
 * hit at runtime (circle areas, rgba, solid/fit/drawRect options, duplicate
 * radius, missing area() for onClick, curve objects).
 */
import path from 'path';
import { promises as fs } from 'fs';
import {
  SOURCE_SKIP_DIRS,
  matchingCallClose,
  maskJsTriviaForCallSearch,
  splitTopLevelCommaSegments,
  matchingSquareClose,
  removeTopLevelObjectKey,
  topLevelObjectKeyMatch,
} from './sourceScan.js';

export const KAPLAY_UNSUPPORTED_CIRCLE_AREA_RE = /Only support polygon and rect shapes/i;

export function addKaplayAreaForMissingOnClick(source, objectName, targetLine = null) {
  if (!objectName || !/^[A-Za-z_$][\w$]*$/.test(objectName)) return source;
  const escaped = objectName.replace(/[$]/g, '\\$&');
  const declaration = new RegExp(
    `((?:const|let)\\s+${escaped}\\s*=\\s*k\\.add\\(\\[\\s*)([\\s\\S]*?)(\\]\\s*\\)\\s*;)`,
    'g',
  );
  const candidates = [...source.matchAll(declaration)];
  if (candidates.length === 0) return source;
  let selected = candidates[0];
  if (Number.isInteger(targetLine) && targetLine > 0) {
    const targetIndex = source.split('\n', targetLine - 1).join('\n').length;
    selected = candidates
      .filter((candidate) => candidate.index <= targetIndex)
      .at(-1) || selected;
  }
  if (/\bk\.area\s*\(/.test(selected[2])) return source;
  const replacement = `${selected[1]}k.area(),\n    ${selected[2]}${selected[3]}`;
  return `${source.slice(0, selected.index)}${replacement}${source.slice(selected.index + selected[0].length)}`;
}

export function addKaplayAreasForOnClickHandlers(source) {
  const handlers = [...source.matchAll(/\b([A-Za-z_$][\w$]*)\.onClick\s*\(/g)]
    .map((match) => ({
      objectName: match[1],
      targetLine: source.slice(0, match.index).split('\n').length,
    }))
    .sort((left, right) => right.targetLine - left.targetLine);
  return handlers.reduce(
    (next, handler) => addKaplayAreaForMissingOnClick(
      next,
      handler.objectName,
      handler.targetLine,
    ),
    source,
  );
}

export function replaceInvalidKaplayFitScale(source) {
  const replacements = [];
  const calls = [...source.matchAll(/(?:window\.)?(?:kaplay|kaboom)\s*\(/g)];
  for (const call of calls) {
    const openParen = source.indexOf('(', call.index);
    const closeParen = matchingCallClose(source, openParen);
    if (closeParen === -1) continue;
    const argsSource = source.slice(openParen + 1, closeParen);
    const args = splitTopLevelCommaSegments(argsSource);
    if (!args || args.length !== 1) continue;
    const config = args[0];
    const scale = topLevelObjectKeyMatch(config, 'scale');
    if (!scale || !/^['"]fit['"]$/i.test(scale.match[3].trim())) continue;
    if (!topLevelObjectKeyMatch(config, 'width') || !topLevelObjectKeyMatch(config, 'height')) continue;
    if (topLevelObjectKeyMatch(config, 'letterbox')) continue;
    const repairedProperties = [...scale.properties];
    repairedProperties[scale.index] = `${scale.match[1]}letterbox${scale.match[2]}true${scale.match[4]}`;
    const leading = config.match(/^\s*/)?.[0] || '';
    const trailing = config.match(/\s*$/)?.[0] || '';
    const repairedConfig = `${leading}{${repairedProperties.join(',')}}${trailing}`;
    const configOffset = argsSource.indexOf(config);
    replacements.push({
      start: openParen + 1 + configOffset,
      end: openParen + 1 + configOffset + config.length,
      value: repairedConfig,
    });
  }
  return replacements.reduceRight(
    (next, replacement) => `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`,
    source,
  );
}

export function removeUnsupportedKaplaySolidComponents(source) {
  const replacements = [];
  let offset = 0;
  while ((offset = source.indexOf('k.add(', offset)) !== -1) {
    const openParen = offset + 'k.add'.length;
    const closeParen = matchingCallClose(source, openParen);
    if (closeParen === -1) break;
    const arrayStart = source.slice(openParen + 1, closeParen).search(/\S/);
    const absoluteArrayStart = arrayStart === -1 ? -1 : openParen + 1 + arrayStart;
    if (absoluteArrayStart === -1 || source[absoluteArrayStart] !== '[') {
      offset = closeParen + 1;
      continue;
    }
    const arrayEnd = matchingSquareClose(source, absoluteArrayStart);
    if (arrayEnd === -1 || arrayEnd > closeParen) {
      offset = closeParen + 1;
      continue;
    }
    const body = source.slice(absoluteArrayStart + 1, arrayEnd);
    const components = splitTopLevelCommaSegments(body);
    if (!components) {
      offset = closeParen + 1;
      continue;
    }
    const solidIndexes = components
      .map((component, index) => (/^\s*k\.solid\s*\(\s*\)\s*$/.test(component) ? index : -1))
      .filter((index) => index !== -1);
    const hasArea = components.some((component) => /^\s*k\.area\s*\(/.test(component));
    const hasBody = components.some((component) => /^\s*k\.body\s*\(/.test(component));
    if (solidIndexes.length === 1 && hasArea && hasBody) {
      replacements.push({
        start: absoluteArrayStart + 1,
        end: arrayEnd,
        value: components.filter((_, index) => index !== solidIndexes[0]).join(','),
      });
    }
    offset = closeParen + 1;
  }
  return replacements.reduceRight(
    (next, replacement) => (
      `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`
    ),
    source,
  );
}

export function replaceUnsupportedKaplayDrawRectSizeOptions(source) {
  const maskedSource = maskJsTriviaForCallSearch(source);
  const replacements = [];
  const calls = [...maskedSource.matchAll(/\bk\.drawRect\s*\(/g)];
  for (const call of calls) {
    const openParen = maskedSource.indexOf('(', call.index);
    const closeParen = matchingCallClose(maskedSource, openParen);
    if (openParen === -1 || closeParen === -1) continue;
    const argsSource = source.slice(openParen + 1, closeParen);
    const args = splitTopLevelCommaSegments(argsSource);
    if (!args || args.length !== 1) continue;
    const config = args[0];
    const size = topLevelObjectKeyMatch(config, 'size');
    if (!size || topLevelObjectKeyMatch(config, 'width') || topLevelObjectKeyMatch(config, 'height')) continue;
    const sizeValue = size.match[3].trim();
    const vecMatch = sizeValue.match(/^k\.vec2\s*\(([\s\S]*)\)$/);
    if (!vecMatch) continue;
    const dimensions = splitTopLevelCommaSegments(vecMatch[1]);
    if (!dimensions || dimensions.length !== 2 || dimensions.some((value) => !value.trim())) continue;
    const repairedProperties = [...size.properties];
    const leading = size.match[1];
    const separator = size.match[2];
    const trailing = size.match[4];
    repairedProperties.splice(
      size.index,
      1,
      `${leading}width${separator}${dimensions[0].trim()}${trailing}`,
      `${leading}height${separator}${dimensions[1].trim()}${trailing}`,
    );
    const configLeading = config.match(/^\s*/)?.[0] || '';
    const configTrailing = config.match(/\s*$/)?.[0] || '';
    const repairedConfig = `${configLeading}{${repairedProperties.join(',')}}${configTrailing}`;
    const configOffset = argsSource.indexOf(config);
    replacements.push({
      start: openParen + 1 + configOffset,
      end: openParen + 1 + configOffset + config.length,
      value: repairedConfig,
    });
  }
  return replacements.reduceRight(
    (next, replacement) => `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`,
    source,
  );
}

export function removeDuplicateKaplayComponentRadius(source) {
  const replacements = [];
  let offset = 0;
  while ((offset = source.indexOf('k.add(', offset)) !== -1) {
    const openParen = offset + 'k.add'.length;
    const closeParen = matchingCallClose(source, openParen);
    if (closeParen === -1) break;
    const arrayStart = source.slice(openParen + 1, closeParen).search(/\S/);
    const absoluteArrayStart = arrayStart === -1 ? -1 : openParen + 1 + arrayStart;
    if (absoluteArrayStart === -1 || source[absoluteArrayStart] !== '[') {
      offset = closeParen + 1;
      continue;
    }
    const arrayEnd = matchingSquareClose(source, absoluteArrayStart);
    if (arrayEnd === -1 || arrayEnd > closeParen) {
      offset = closeParen + 1;
      continue;
    }
    const body = source.slice(absoluteArrayStart + 1, arrayEnd);
    const components = splitTopLevelCommaSegments(body);
    if (!components) {
      offset = closeParen + 1;
      continue;
    }
    const componentOwnsRadius = components.some((component) => {
      const trimmed = component.trim();
      if (/^k\.circle\s*\(/.test(trimmed)) return true;
      if (!/^k\.rect\s*\(/.test(trimmed)) return false;
      const openParen = trimmed.indexOf('(');
      const closeParen = matchingCallClose(trimmed, openParen);
      if (closeParen === -1) return false;
      const args = splitTopLevelCommaSegments(trimmed.slice(openParen + 1, closeParen));
      return Boolean(args?.some((arg) => removeTopLevelObjectKey(arg, 'radius') !== arg));
    });
    if (!componentOwnsRadius) {
      offset = closeParen + 1;
      continue;
    }
    const repaired = components.map((component) => removeTopLevelObjectKey(component, 'radius'));
    const changedIndexes = repaired
      .map((component, index) => (component !== components[index] ? index : -1))
      .filter((index) => index !== -1);
    if (changedIndexes.length === 1) {
      replacements.push({
        start: absoluteArrayStart + 1,
        end: arrayEnd,
        value: repaired.join(','),
      });
    }
    offset = closeParen + 1;
  }
  return replacements.reduceRight(
    (next, replacement) => (
      `${next.slice(0, replacement.start)}${replacement.value}${next.slice(replacement.end)}`
    ),
    source,
  );
}

export async function repairDuplicateKaplayComponentRadius(projectDir) {
  const gamePath = path.join(projectDir, 'src', 'game.js');
  let source;
  try { source = await fs.readFile(gamePath, 'utf-8'); } catch { return null; }
  const next = removeDuplicateKaplayComponentRadius(source);
  if (next === source) return null;
  await fs.writeFile(gamePath, next);
  return {
    file: path.join('src', 'game.js'),
    note: 'removed a custom radius property already owned by a KAPLAY shape component',
  };
}

export async function repairInvalidKaplayFitScale(projectDir) {
  const gamePath = path.join(projectDir, 'src', 'game.js');
  let source;
  try { source = await fs.readFile(gamePath, 'utf-8'); } catch { return null; }
  const next = replaceInvalidKaplayFitScale(source);
  if (next === source) return null;
  await fs.writeFile(gamePath, next);
  return {
    file: path.join('src', 'game.js'),
    note: 'replaced nonnumeric KAPLAY fit scaling with fixed-size letterboxing',
  };
}

export async function repairUnsupportedKaplaySolidComponents(projectDir) {
  const gamePath = path.join(projectDir, 'src', 'game.js');
  let source;
  try { source = await fs.readFile(gamePath, 'utf-8'); } catch { return null; }
  const next = removeUnsupportedKaplaySolidComponents(source);
  if (next === source) return null;
  await fs.writeFile(gamePath, next);
  return {
    file: path.join('src', 'game.js'),
    note: 'removed obsolete KAPLAY solid components from area/body collision objects',
  };
}

export async function repairUnsupportedKaplayDrawRectSizeOptions(projectDir) {
  const changed = [];
  const walk = async (dir) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SOURCE_SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!entry.isFile() || path.extname(entry.name) !== '.js') continue;
      let source;
      try { source = await fs.readFile(file, 'utf-8'); } catch { continue; }
      const next = replaceUnsupportedKaplayDrawRectSizeOptions(source);
      if (next === source) continue;
      await fs.writeFile(file, next);
      changed.push(path.relative(projectDir, file));
    }
  };
  await walk(path.join(projectDir, 'src'));
  if (changed.length === 0) return null;
  return {
    file: changed.join(', '),
    note: `replaced obsolete KAPLAY drawRect size options in ${changed.length} source file(s)`,
  };
}

export async function repairKaplayMissingOnClickArea(projectDir, haystack) {
  const match = haystack.match(/TypeError:\s*([A-Za-z_$][\w$]*)\.onClick is not a function/i);
  if (!match) return null;
  const gamePath = path.join(projectDir, 'src', 'game.js');
  let source;
  try { source = await fs.readFile(gamePath, 'utf-8'); } catch { return null; }
  const next = addKaplayAreasForOnClickHandlers(source);
  if (next === source) return null;
  await fs.writeFile(gamePath, next);
  return {
    file: path.join('src', 'game.js'),
    note: `added collision geometry required by ${match[1]}.onClick`,
  };
}

function replaceUnsupportedKaplayCircleAreas(source) {
  const needle = 'k.area({';
  let cursor = 0;
  let output = '';
  let changed = false;

  while (cursor < source.length) {
    const start = source.indexOf(needle, cursor);
    if (start === -1) {
      output += source.slice(cursor);
      break;
    }
    output += source.slice(cursor, start);

    let depth = 0;
    let quote = null;
    let escaped = false;
    let end = -1;
    for (let i = start + 'k.area'.length; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth++;
      if (ch === ')') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }

    if (end === -1) {
      output += source.slice(start);
      break;
    }
    const call = source.slice(start, end);
    if (/shape\s*:\s*new\s+k\.Circle\s*\(/.test(call)) {
      output += 'k.area()';
      changed = true;
    } else {
      output += call;
    }
    cursor = end;
  }
  return { source: output, changed };
}

export async function repairKaplayCircleAreas(projectDir) {
  const candidates = [];
  const extensions = new Set(['.js', '.mjs', '.cjs']);
  const skipDirs = new Set(['node_modules', '.git', '.next', 'dist', 'out', 'vendor']);
  const walk = async (dir) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) await walk(file);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
        candidates.push(file);
      }
    }
  };
  await walk(projectDir);
  const fixed = [];
  for (const file of candidates) {
    let source;
    try { source = await fs.readFile(file, 'utf-8'); } catch { continue; }
    const result = replaceUnsupportedKaplayCircleAreas(source);
    if (!result.changed) continue;
    await fs.writeFile(file, result.source);
    fixed.push(path.relative(projectDir, file));
  }
  if (fixed.length === 0) return null;
  return {
    file: fixed.join(', '),
    note: `replaced unsupported custom Circle collision areas in ${fixed.join(', ')}`,
  };
}

export async function repairKaplayRgba(projectDir) {
  const fixed = [];
  const extensions = new Set(['.js', '.mjs', '.cjs']);
  const walk = async (dir) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SOURCE_SKIP_DIRS.has(entry.name) || entry.name === 'vendor' || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!entry.isFile() || !extensions.has(path.extname(entry.name))) continue;
      let source;
      try { source = await fs.readFile(file, 'utf-8'); } catch { continue; }
      const next = source.replace(
        /color\s*:\s*k\.rgba\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g,
        'color: k.rgb($1, $2, $3), opacity: $4',
      );
      if (next === source) continue;
      await fs.writeFile(file, next);
      fixed.push(path.relative(projectDir, file));
    }
  };
  await walk(projectDir);
  if (fixed.length === 0) return null;
  return {
    file: fixed.join(', '),
    note: `replaced unsupported KAPLAY rgba draw colors in ${fixed.join(', ')}`,
  };
}

export function replaceUnsupportedKaplayCurveObjects(source) {
  return source.replace(
    /\b([A-Za-z_$][\w$]*)\.drawCurve\(\{\s*pt:\s*([\s\S]*?),\s*end:\s*([\s\S]*?),\s*control:\s*[\s\S]*?,\s*color:\s*([^,}]+),\s*width:\s*([^}]+)\}\);/g,
    (_match, receiver, start, end, color, width) => (
      `${receiver}.drawLine({ p1: ${start.trim()}, p2: ${end.trim()}, `
      + `color: ${color.trim()}, width: ${width.trim()} });`
    ),
  );
}

export async function repairKaplayCurveObjects(projectDir) {
  const fixed = [];
  const walk = async (dir) => {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (SOURCE_SKIP_DIRS.has(entry.name) || entry.name === 'vendor' || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!entry.isFile() || !['.js', '.mjs', '.cjs'].includes(path.extname(entry.name))) continue;
      let source;
      try { source = await fs.readFile(file, 'utf-8'); } catch { continue; }
      const next = replaceUnsupportedKaplayCurveObjects(source);
      if (next === source) continue;
      await fs.writeFile(file, next);
      fixed.push(path.relative(projectDir, file));
    }
  };
  await walk(projectDir);
  if (fixed.length === 0) return null;
  return {
    file: fixed.join(', '),
    note: `replaced unsupported KAPLAY drawCurve option objects in ${fixed.join(', ')}`,
  };
}
