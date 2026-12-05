import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { promptHistory } from './promptHistory';

const msg = (id: string, role: Message['role'], content: string): Message => ({
  id, role, content, timestamp: `2026-09-01T10:0${id.slice(1)}:00.000Z`,
});

describe('promptHistory', () => {
  it('pairs each prompt with its first reply, newest first', () => {
    const entries = promptHistory([
      msg('u1', 'user', 'A habit tracker'),
      msg('a1', 'assistant', ''),
      msg('a2', 'assistant', 'Built   your\nhabit tracker.'),
      msg('u3', 'user', 'Add streaks'),
    ]);
    expect(entries.map((e) => e.prompt)).toEqual(['Add streaks', 'A habit tracker']);
    expect(entries[1]!.outcome).toBe('Built your habit tracker.');
    expect(entries[0]!.outcome).toBeNull();
  });

  it('skips empty prompts and never pairs a reply with an earlier prompt', () => {
    const entries = promptHistory([
      msg('u1', 'user', 'First'),
      msg('u2', 'user', '   '),
      msg('a3', 'assistant', 'Reply after an empty prompt'),
    ]);
    expect(entries).toEqual([{ id: 'u1', prompt: 'First', timestamp: '2026-09-01T10:01:00.000Z', outcome: null }]);
  });

  it('trims a long reply to one glance', () => {
    const [entry] = promptHistory([msg('u1', 'user', 'x'), msg('a2', 'assistant', 'y'.repeat(500))]);
    expect(entry!.outcome!.length).toBe(220);
    expect(entry!.outcome!.endsWith('…')).toBe(true);
  });

  it('is empty for a fresh project', () => {
    expect(promptHistory([])).toEqual([]);
  });
});
