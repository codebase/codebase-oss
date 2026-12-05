/**
 * Project CONTEXT.md — the owner's brief first, scaffold notes after.
 *
 * The system prompt injects CONTEXT.md under "written by the project owner.
 * Respect these requirements". The scaffold copy used to leave the
 * scaffold's own CONTEXT.md there, and the pre-build seeder skips any file
 * that already exists, so the "owner" section was really scaffold
 * boilerplate (down to a default brand). After the scaffold is cloned we
 * write the owner's request at the top and keep the scaffold's technical
 * notes below it.
 */
import { promises as fs } from 'fs';
import path from 'path';

export const OWNER_CONTEXT_MARKER = '<!-- codebase:owner-context -->';
const MAX_BRIEF_CHARS = 4_000;

function answerText(answer) {
  if (typeof answer === 'string') return answer;
  if (Array.isArray(answer)) {
    return answer
      .map((value) => (value && typeof value === 'object' ? (value.label || value.id || '') : String(value)))
      .filter(Boolean)
      .join(', ');
  }
  if (answer && typeof answer === 'object') return String(answer.label || answer.id || answer.value || '');
  return answer == null ? '' : String(answer);
}

/**
 * @param {{ prompt?: string, qaHistory?: Array<{questionText?: string, answer?: unknown}> }} input
 * @returns {string}
 */
export function buildOwnerContextSection({ prompt = '', qaHistory = [] } = {}) {
  const brief = String(prompt || '').trim();
  const clipped = brief.length > MAX_BRIEF_CHARS ? `${brief.slice(0, MAX_BRIEF_CHARS)}…` : brief;
  const lines = [
    '# Project Context',
    '',
    OWNER_CONTEXT_MARKER,
    '<!-- Written from your build request. Edit freely; the AI reads this on every build. -->',
    '',
    '## What the owner asked for',
    '',
    clipped || '_No description yet. Describe the product here._',
    '',
  ];
  const answers = (Array.isArray(qaHistory) ? qaHistory : [])
    .map((entry) => ({ question: String(entry?.questionText || '').trim(), answer: answerText(entry?.answer).trim() }))
    .filter((entry) => entry.question && entry.answer && entry.answer !== 'undefined' && entry.answer !== 'null');
  if (answers.length > 0) {
    lines.push('## Owner preferences', '');
    for (const { question, answer } of answers) lines.push(`- ${question} ${answer}`);
    lines.push('');
  }
  lines.push(
    '## Brand',
    '',
    '- Use the product name, palette, and tone the owner gave above.',
    '- If the owner named no brand, invent a short, fitting name and a palette that suit this app and its audience. Never brand it after the platform or the scaffold.',
    '',
  );
  return lines.join('\n');
}

/** Drop the scaffold file's title and editor note so it nests under ours. */
function scaffoldBody(scaffoldContext) {
  return String(scaffoldContext || '')
    .replace(/^\s*#\s+[^\n]*\n/, '')
    .replace(/^\s*(?:>[^\n]*\n)+/, '')
    .trim();
}

export function mergeProjectContext(ownerSection, scaffoldContext) {
  const body = scaffoldBody(scaffoldContext);
  if (!body) return `${ownerSection.trimEnd()}\n`;
  return `${ownerSection.trimEnd()}\n\n---\n\n# Scaffold notes (technical)\n\n${body}\n`;
}

/**
 * Write the merged CONTEXT.md unless the owner section is already there
 * (idempotent across retries and follow-ups). Never throws.
 *
 * @returns {Promise<boolean>} whether the file was written
 */
export async function writeOwnerProjectContext(projectDir, { prompt, qaHistory } = {}) {
  if (!projectDir) return false;
  const file = path.join(projectDir, 'CONTEXT.md');
  let existing = '';
  try {
    existing = await fs.readFile(file, 'utf-8');
  } catch { /* no scaffold context — owner section alone */ }
  if (existing.includes(OWNER_CONTEXT_MARKER)) return false;
  try {
    await fs.writeFile(file, mergeProjectContext(buildOwnerContextSection({ prompt, qaHistory }), existing), 'utf-8');
    return true;
  } catch {
    return false;
  }
}
