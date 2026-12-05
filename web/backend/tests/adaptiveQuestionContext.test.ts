import { describe, expect, it } from 'vitest';

// @ts-expect-error plain JavaScript module
import { scaffoldQuestionContext } from '../codex/adaptiveQuestionContext.js';

describe('scaffoldQuestionContext', () => {
  it('locks React questions to the selected React/Vite starter', () => {
    const context = scaffoldQuestionContext('scaffold-react');

    expect(context).toContain('React (Vite)');
    expect(context).toContain('already fixed');
    expect(context).toContain('NEVER ask which framework');
    expect(context).toContain('Do not offer alternatives');
  });

  it('returns no constraint when no known scaffold was selected', () => {
    expect(scaffoldQuestionContext()).toBe('');
    expect(scaffoldQuestionContext('custom-scaffold')).toBe('');
  });
});
