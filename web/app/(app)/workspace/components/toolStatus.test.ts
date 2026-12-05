import { describe, it, expect } from 'vitest';
import {
  buildCompletionLine,
  toolStatusActive,
  toolStatusDone,
  thinkingVerb,
  THINKING_VERBS,
} from './toolStatus';

describe('toolStatus', () => {
  it('names the file being touched', () => {
    expect(toolStatusActive('write_file', { path: 'src/components/Header.tsx' })).toBe('Writing Header.tsx');
    expect(toolStatusDone('write_file', { path: 'src/components/Header.tsx' })).toBe('Wrote Header.tsx');
    expect(toolStatusActive('edit_file', { path: 'app/page.tsx' })).toBe('Editing page.tsx');
    expect(toolStatusActive('read_file', { path: 'package.json' })).toBe('Reading package.json');
  });

  it('summarizes commands and searches', () => {
    expect(toolStatusActive('execute', { command: 'npm run build\n# more' })).toBe('Running npm run build');
    expect(toolStatusActive('search_files', { query: 'useState' })).toBe('Searching for “useState”');
    expect(toolStatusActive('web_search', { query: 'stripe webhooks' })).toBe('Searching the web for “stripe webhooks”');
  });

  it('speaks plainly about the backend', () => {
    expect(toolStatusActive('backend_create_table', { name: 'recipes' })).toBe('Creating the recipes table');
    expect(toolStatusDone('backend_create_table', { name: 'recipes' })).toBe('Created the recipes table');
    expect(toolStatusActive('backend_provision', {})).toBe('Setting up your backend');
  });

  it('never shows a raw snake_case tool name', () => {
    expect(toolStatusActive('some_new_tool', {})).toBe('Some New Tool');
    expect(toolStatusActive('write_file', undefined)).not.toMatch(/_/);
  });

  it('thinking verbs are stable per tick', () => {
    expect(thinkingVerb(0)).toBe(THINKING_VERBS[0]);
    expect(thinkingVerb(THINKING_VERBS.length)).toBe(THINKING_VERBS[0]);
    expect(typeof thinkingVerb(99)).toBe('string');
  });

  it('does not present restored completion hydration as a zero-second build', () => {
    expect(buildCompletionLine(0, 0)).toBe('Built your app');
    expect(buildCompletionLine(999, 0)).toBe('Built your app');
    expect(buildCompletionLine(1_000, 0)).toBe('Built your app in 1s');
    expect(buildCompletionLine(134_000, 0)).toBe('Built your app in 2m 14s');
  });
});
