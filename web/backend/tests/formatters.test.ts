/**
 * Unit tests for backend/ws/formatters.js
 * Tier 1 — Pure formatter functions, zero side effects
 */
import { describe, it, expect } from 'vitest';
import {
  formatAnswersAsText,
  extractFeatures,
  buildHistorySection,
  formatErrorContext,
  buildConversationSummary,
  buildEnrichedPrompt,
  getPlatformConstraints,
} from '../ws/formatters.js';

// ────────────────────────────────────────────────────────────────────────
// formatAnswersAsText
// ────────────────────────────────────────────────────────────────────────
describe('formatAnswersAsText', () => {
  it('should pass through string answers unchanged', () => {
    expect(formatAnswersAsText('My raw answer')).toBe('My raw answer');
  });

  it('should format object answers with entries', () => {
    const answers = { color: 'blue', size: 'large' };
    const result = formatAnswersAsText(answers);
    expect(result).toContain('color: blue');
    expect(result).toContain('size: large');
    expect(result).toContain('Here are my answers');
  });

  it('should format array answers as comma-separated', () => {
    const answers = { features: ['auth', 'dashboard', 'api'] };
    const result = formatAnswersAsText(answers);
    expect(result).toContain('auth, dashboard, api');
  });

  it('should use label or id for object answer values', () => {
    const answers = { theme: { label: 'Dark Mode', id: 'dark' } };
    const result = formatAnswersAsText(answers);
    expect(result).toContain('Dark Mode');
  });

  it('should JSON.stringify answer objects without label or id', () => {
    const answers = { custom: { value: 42 } };
    const result = formatAnswersAsText(answers);
    expect(result).toContain('42');
  });
});

// ────────────────────────────────────────────────────────────────────────
// extractFeatures
// ────────────────────────────────────────────────────────────────────────
describe('extractFeatures', () => {
  it('should extract string values', () => {
    const answers = { q1: 'Auth', q2: 'Dashboard' };
    const result = extractFeatures(answers);
    expect(result).toContain('Auth');
    expect(result).toContain('Dashboard');
  });

  it('should extract from arrays', () => {
    const answers = { features: ['Login', 'Signup', 'Profile'] };
    const result = extractFeatures(answers);
    expect(result).toContain('Login');
    expect(result).toContain('Signup');
  });

  it('should extract label from objects', () => {
    const answers = { theme: { label: 'Dark' } };
    const result = extractFeatures(answers);
    expect(result).toContain('Dark');
  });

  it('should cap at 7 features', () => {
    const answers: Record<string, string> = {};
    for (let i = 0; i < 10; i++) {
      answers[`q${i}`] = `Feature ${i}`;
    }
    const result = extractFeatures(answers);
    expect(result.length).toBeLessThanOrEqual(7);
  });
});

// ────────────────────────────────────────────────────────────────────────
// buildHistorySection
// ────────────────────────────────────────────────────────────────────────
describe('buildHistorySection', () => {
  it('should return empty string for no history', () => {
    expect(buildHistorySection({ followUpHistory: [] })).toBe('');
    expect(buildHistorySection({})).toBe('');
  });

  it('should return markdown for 1 entry', () => {
    const session = {
      followUpHistory: [{ prompt: 'Fix the button', filesChanged: ['App.tsx'], summary: 'Fixed' }],
    };
    const result = buildHistorySection(session);
    expect(result).toContain('Build History');
    expect(result).toContain('Fix the button');
    expect(result).toContain('App.tsx');
    expect(result).toContain('Fixed');
  });

  it('should cap at 8 entries', () => {
    const history = Array.from({ length: 12 }, (_, i) => ({
      prompt: `Change ${i}`,
      filesChanged: [],
    }));
    const result = buildHistorySection({ followUpHistory: history });
    // Should only contain entries 4-11 (last 8)
    const lines = result.split('\n').filter(l => /^\d+\./.test(l));
    expect(lines.length).toBeLessThanOrEqual(8);
  });
});

// ────────────────────────────────────────────────────────────────────────
// formatErrorContext
// ────────────────────────────────────────────────────────────────────────
describe('formatErrorContext', () => {
  it('should return empty string when no errors', () => {
    expect(formatErrorContext({})).toBe('');
    expect(formatErrorContext({ previewErrors: [], lastValidationWarnings: [] })).toBe('');
  });

  it('should format preview errors', () => {
    const session = {
      previewErrors: [
        { type: 'error', message: 'Cannot read undefined', source: 'App.tsx', line: 42 },
      ],
    };
    const result = formatErrorContext(session);
    expect(result).toContain('Known problems in the current app');
    expect(result).toContain('Cannot read undefined');
    expect(result).toContain('App.tsx:42');
  });

  it('describes a delivered-with-runtime-error build as a known problem, not a task', () => {
    const session = {
      lastBuildFailure: {
        reason: 'runtime-error-unresolved',
        hint: "The app renders but throws an error QA could not repair: ReferenceError: Cannot access 'openCreator' before initialization",
        at: Date.now(),
      },
    };
    const result = formatErrorContext(session);
    expect(result).toContain('runtime-error-unresolved');
    expect(result).toContain('openCreator');
    expect(result).not.toMatch(/continue\/repair from there/);
  });

  it('should format validation warnings', () => {
    const session = {
      lastValidationWarnings: ['Missing index.html', 'No package.json found'],
    };
    const result = formatErrorContext(session);
    expect(result).toContain('Validation warnings from the last build');
    expect(result).toContain('Missing index.html');
  });

  it('should include both errors and warnings when present', () => {
    const session = {
      previewErrors: [{ type: 'error', message: 'err' }],
      lastValidationWarnings: ['warn'],
    };
    const result = formatErrorContext(session);
    expect(result).toContain('Known problems in the current app');
    expect(result).toContain('Browser errors');
    expect(result).toContain('Validation warnings');
  });
});

// ────────────────────────────────────────────────────────────────────────
// buildConversationSummary
// ────────────────────────────────────────────────────────────────────────
describe('buildConversationSummary', () => {
  it('should include original prompt when present', () => {
    const session = { originalPrompt: 'Build a todo app' };
    const result = buildConversationSummary(session);
    expect(result).toContain('Build a todo app');
  });

  it('should include follow-up history', () => {
    const session = {
      originalPrompt: 'Build app',
      followUpHistory: [
        { prompt: 'Add dark mode', summary: 'Added dark theme' },
      ],
    };
    const result = buildConversationSummary(session);
    expect(result).toContain('Add dark mode');
    expect(result).toContain('Added dark theme');
  });

  it('should respect maxEntries limit', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({ prompt: `Change ${i}` }));
    const result = buildConversationSummary({ followUpHistory: history }, 3);
    const userLines = result.split('\n').filter(l => l.includes('User:'));
    expect(userLines.length).toBeLessThanOrEqual(3);
  });
});

// ────────────────────────────────────────────────────────────────────────
// buildEnrichedPrompt
// ────────────────────────────────────────────────────────────────────────
describe('buildEnrichedPrompt', () => {
  it('should include user prompt', () => {
    const result = buildEnrichedPrompt({
      prompt: 'Fix the header',
      fileList: 'App.tsx, Header.tsx',
      convoBlock: '',
      errorContext: '',
      preFlightBlock: '',
    });
    expect(result).toContain('Fix the header');
  });

  it('should include edit_file instruction when full source present', () => {
    const result = buildEnrichedPrompt({
      prompt: 'Fix',
      fileList: '',
      convoBlock: '',
      errorContext: '',
      preFlightBlock: 'complete source code included',
    });
    expect(result).toContain('edit_file');
    expect(result).toContain('COMPLETE source code');
  });

  it('should include read_file instruction when partial source', () => {
    const result = buildEnrichedPrompt({
      prompt: 'Fix',
      fileList: '',
      convoBlock: '',
      errorContext: '',
      preFlightBlock: 'PARTIAL source shown',
    });
    expect(result).toContain('read_file');
    expect(result).toContain('SOME project files');
  });

  it('puts the request first and frames pre-existing errors as context the request outranks', () => {
    // Session 9f12533a: the follow-up "Add a dark mode toggle in the header"
    // spent five minutes on a runtime error the prompt had told it to fix.
    const errorContext = formatErrorContext({
      previewErrors: [{ type: 'runtime', message: "ReferenceError: Cannot access 'openCreator' before initialization", source: 'src/pages/home.js', line: 48 }],
    });
    const result = buildEnrichedPrompt({
      prompt: 'Add a dark mode toggle in the header',
      fileList: 'index.html, src/main.js',
      convoBlock: '',
      errorContext,
      preFlightBlock: '',
    });
    const request = result.indexOf('Add a dark mode toggle in the header');
    const context = result.indexOf('Known problems');
    expect(request).toBeGreaterThanOrEqual(0);
    expect(context).toBeGreaterThan(request);
    expect(result).toContain('openCreator');
    expect(result).toMatch(/is the task/i);
    expect(result).toMatch(/only if it blocks the request or is a one-line fix/i);
    expect(result).not.toContain('BROWSER ERRORS');
    expect(result).not.toMatch(/Fix them\./);
  });

  it('should not include a known-problems section when errorContext is empty', () => {
    const result = buildEnrichedPrompt({
      prompt: 'Fix',
      fileList: '',
      convoBlock: '',
      errorContext: '',
      preFlightBlock: '',
    });
    expect(result).not.toContain('Known problems');
  });

  it('requires follow-up changes to update the visible persisted source of truth', () => {
    const result = buildEnrichedPrompt({
      prompt: 'Replace every stale job timestamp with today',
      fileList: 'src/App.tsx, src/store.ts',
      convoBlock: '',
      errorContext: '',
      preFlightBlock: '',
    });
    expect(result).toContain('runtime source of truth');
    expect(result).toContain('survive a full reload');
    expect(result).toContain('localStorage');
    expect(result).toContain('narrowest versioned migration');
    expect(result).toContain('never clear all persisted state');
  });
});

// ────────────────────────────────────────────────────────────────────────
// getPlatformConstraints
// ────────────────────────────────────────────────────────────────────────
describe('getPlatformConstraints', () => {
  it('should return built-frontend constraints', () => {
    const result = getPlatformConstraints('built-frontend');
    expect(result).toContain('frontend framework');
    expect(result).toContain('dist/');
  });

  it('should return node-backend constraints', () => {
    const result = getPlatformConstraints('node-backend');
    expect(result).toContain('Node.js backend');
    expect(result).toContain('process.env.PORT');
  });

  it('should return nextjs constraints', () => {
    const result = getPlatformConstraints('nextjs');
    expect(result).toContain('Next.js');
    expect(result).toContain('App Router');
  });

  it('should return fullstack constraints', () => {
    const result = getPlatformConstraints('fullstack');
    expect(result).toContain('Frontend');
    expect(result).toContain('Backend');
  });

  it('should return default/static constraints for undefined', () => {
    const result = getPlatformConstraints(undefined);
    expect(result).toContain('Platform Capabilities');
    expect(result).toContain('vanilla HTML/CSS/JS');
  });

  it('should return default for static type', () => {
    const result = getPlatformConstraints('static');
    expect(result).toContain('Platform Capabilities');
  });
});
