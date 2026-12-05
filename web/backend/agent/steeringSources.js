/**
 * Where a message injected into a running build came from, and how the
 * build pane should describe it.
 *
 * Two different things reach the agent between turns: the steering queue
 * (the user's notes, browser errors from the live preview) and post-edit
 * checks the platform runs on the files the agent just wrote. They used to
 * share one label, "Preview runtime feedback reached the agent", so a
 * TypeScript error after an edit read as a broken preview.
 */

const PREVIEW_RUNTIME_MARKER = '[Preview runtime feedback]';
const USER_STEERING_MARKER = '[User steering';

/** @param {{content?: unknown}} message */
export function steeringMessageSource(message) {
  const content = typeof message?.content === 'string' ? message.content : '';
  if (content.startsWith(PREVIEW_RUNTIME_MARKER)) return 'preview-runtime';
  if (content.startsWith(USER_STEERING_MARKER)) return 'user';
  return 'other';
}

/** What a post-edit reminder (diagnosticsRunner.js) reported. */
export function postEditReminderKinds(reminder) {
  const text = String(reminder || '');
  const kinds = [];
  if (/tsc --noEmit reports \d+ error/.test(text)) kinds.push('type-errors');
  if (/JavaScript syntax check failed/.test(text)) kinds.push('syntax-errors');
  if (text.includes('[Live preview]')) kinds.push('starter-page');
  return kinds;
}

/**
 * Progress copy for an AgentEvent.STEERING_MESSAGES event.
 * @returns {{ message: string, data: string }}
 */
export function steeringProgress(event = {}) {
  if (event.source === 'post-edit') {
    const kinds = Array.isArray(event.kinds) ? event.kinds : [];
    const types = kinds.includes('type-errors');
    const syntax = kinds.includes('syntax-errors');
    const message = types && syntax
      ? 'Fixing type and syntax errors found after the last edit'
      : types
        ? 'Fixing type errors found after the last edit'
        : syntax
          ? 'Fixing syntax errors found after the last edit'
          : kinds.includes('starter-page')
            ? 'Replacing the starter page so the live preview shows your app'
            : 'Checking the last edit and fixing what it found';
    return { message, data: 'post-edit-diagnostics' };
  }
  const sources = Array.isArray(event.sources) ? event.sources : [];
  if (sources.includes('preview-runtime')) {
    return {
      message: 'Preview runtime feedback reached the agent — steering the next fix',
      data: 'preview-runtime-steering',
    };
  }
  if (sources.includes('user')) {
    return { message: 'Your note reached the agent — applying it next', data: 'user-steering' };
  }
  return { message: 'New guidance reached the agent', data: 'steering' };
}
