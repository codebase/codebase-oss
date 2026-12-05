// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { MantineProvider } from '@mantine/core';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { conversationText, WorkspaceConversation } from './WorkspaceConversation';
import { workspaceColors } from './AdvancedDrawer';
import type { Message } from '../types';
import type { NarratorMessage } from '../hooks/useBuildNarrator';

const message = (content: string, role: Message['role'] = 'assistant'): Message => ({ id: content, content, role, timestamp: '2026-10-14T12:00:00Z' });
const view = (props: Partial<React.ComponentProps<typeof WorkspaceConversation>>) => <MantineProvider><WorkspaceConversation messages={[]} colors={workspaceColors(true)} isDark {...props} /></MantineProvider>;
afterEach(cleanup);

describe('desktop build conversation', () => {
  it('keeps user and assistant messages in the restored order', () => {
    render(view({ messages: [message('A habit tracker', 'user'), message('Added daily streaks.')], status: 'Checking preview' }));
    const entries = screen.getAllByRole('article');
    expect(entries[0]?.textContent).toContain('A habit tracker');
    expect(entries[1]?.textContent).toContain('Added daily streaks.');
    expect(screen.getByRole('status').textContent).toBe('Checking preview');
  });

  it('does not expose structured protocol JSON as chat prose', () => {
    expect(conversationText(message(JSON.stringify({ type: 'interactive-questions', data: { questions: [] } })))).toBe('');
    expect(conversationText(message(JSON.stringify({ type: 'narration', text: 'Adding the chart' })))).toBe('Adding the chart');
  });

  it('renders generated text as text rather than executable markup', () => {
    render(view({ messages: [message('<script>bad()</script>')] }));
    expect(screen.getByText('<script>bad()</script>')).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
  });

  it('restores the Glue summary rather than silently dropping its structured payload', () => {
    const summary = message(JSON.stringify({ type: 'assistant-summary', data: { keyFeatures: ['Daily streaks'], designApproach: ['Compact dashboard'], structure: ['Saved habits'], internal: 'not user copy' } }));
    render(view({ messages: [summary] }));
    expect(screen.getByRole('article')).toHaveTextContent('Daily streaks');
    expect(screen.getByRole('article')).toHaveTextContent('Compact dashboard');
    expect(screen.queryByText('not user copy')).not.toBeInTheDocument();
    expect(screen.getByRole('article').textContent).not.toContain('assistant-summary');
  });

  it('interleaves Glue narration between the request and completion in chronological order', () => {
    const start = Date.parse('2026-10-14T12:00:00Z');
    const narration: NarratorMessage = { id: 'n1', role: 'narrator', status: 'final', ts: start + 1000, text: 'Adding streak tracking and saving each habit.' };
    const completion = { ...message('Your habit tracker is ready.'), timestamp: new Date(start + 2000).toISOString() };
    render(view({ messages: [message('A habit tracker', 'user'), completion], narratorMessages: [narration] }));
    const entries = screen.getAllByRole('article');
    expect(entries[0]).toHaveTextContent('A habit tracker');
    expect(entries[1]).toHaveTextContent(narration.text);
    expect(entries[2]).toHaveTextContent(completion.content);
    expect(screen.getByRole('img', { name: 'Codebase' })).toBeInTheDocument();
  });

  it('updates one boxed Glue message as tokens arrive and commits its authoritative final text', () => {
    const narration: NarratorMessage = { id: 'n1', role: 'narrator', status: 'streaming', ts: 1, text: 'Adding daily', chunks: [{ key: 'c1', text: 'Adding daily' }] };
    const ui = render(view({ narratorMessages: [narration] }));
    expect(screen.getByRole('article', { name: 'Codebase build update' })).toHaveAttribute('aria-busy', 'true');
    ui.rerender(view({ narratorMessages: [{ ...narration, status: 'final', text: 'Adding daily streaks and persistent habits.' }] }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article')).toHaveTextContent('Adding daily streaks and persistent habits.');
    expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'false');
  });

  it('does not duplicate a narration already present in the restored conversation', () => {
    const text = 'Adding daily streaks.';
    render(view({ messages: [message(JSON.stringify({ type: 'narration', text }))], narratorMessages: [{ id: 'n1', role: 'narrator', status: 'final', ts: 1, text }] }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('escapes streamed Glue output rather than executing its markup', () => {
    render(view({ narratorMessages: [{ id: 'n1', role: 'narrator', status: 'streaming', ts: 1, text: '<img src=x onerror=bad()> Building habits' }] }));
    expect(screen.getByText('<img src=x onerror=bad()> Building habits')).toBeInTheDocument();
    expect(document.querySelector('img[src=x]')).toBeNull();
  });

  it('hides historical tool calls and arguments in streamed chunks and restored narration', () => {
    const text = 'Adding lists. <function_calls><invoke name="read_file">private.txt</invoke></function_calls>';
    const ui = render(view({ narratorMessages: [{ id: 'n1', role: 'narrator', status: 'streaming', ts: 1, text,
      chunks: [{ key: 'c1', text: 'Adding lists. <fun' }, { key: 'c2', text: text.slice(18) }] }] }));
    expect(screen.getByText('Adding lists.')).toBeInTheDocument();
    expect(screen.queryByText(/private.txt|function_calls|<fun/)).not.toBeInTheDocument();
    ui.rerender(view({ messages: [message(JSON.stringify({ type: 'narration', text }))] }));
    expect(screen.getByText('Adding lists.')).toBeInTheDocument();
    expect(screen.queryByText(/private.txt|function_calls/)).not.toBeInTheDocument();
  });
});
