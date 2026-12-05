import { describe, it, expect } from 'vitest';
import {
  relative, dayBucket, initials, djb2, fingerprint, isLikelyValidShape,
  parseSlash, suggestSlash, plainPreview, renderMarkdown, debounce, createStore,
} from './util';

describe('relative time', () => {
  const now = new Date('2026-05-03T12:00:00Z').getTime();
  it('says "now" for under 30 s', () => {
    expect(relative(now - 5_000, now)).toBe('now');
    expect(relative(now - 29_000, now)).toBe('now');
  });
  it('seconds, minutes, hours', () => {
    expect(relative(now - 45_000, now)).toBe('45s');
    expect(relative(now - 5 * 60_000, now)).toBe('5m');
    expect(relative(now - 3 * 3600_000, now)).toBe('3h');
  });
  it('falls back to weekday after a day', () => {
    const out = relative(now - 2 * 24 * 3600_000, now);
    expect(out).toMatch(/^[A-Za-z]{3,}/);
  });
});

describe('dayBucket', () => {
  const now = new Date('2026-05-03T12:00:00Z').getTime();
  it('labels Today', () => { expect(dayBucket(now - 60_000, now)).toBe('Today'); });
  it('labels Yesterday', () => { expect(dayBucket(now - 25 * 3600_000, now)).toBe('Yesterday'); });
  it('returns a longer label otherwise', () => {
    const out = dayBucket(now - 6 * 24 * 3600_000, now);
    expect(out.length).toBeGreaterThan(3);
  });
});

describe('initials & djb2', () => {
  it('one-word -> two letters upper', () => { expect(initials('codebase')).toBe('CO'); });
  it('two-word -> first of each', () => { expect(initials('Ada Lovelace')).toBe('AL'); });
  it('handles whitespace', () => { expect(initials('  alan  turing  ')).toBe('AT'); });
  it('djb2 is deterministic', () => {
    expect(djb2('codebase')).toBe(djb2('codebase'));
    expect(djb2('codebase')).not.toBe(djb2('codebbse'));
  });
});

describe('fingerprint + shape', () => {
  it('masks middle bytes', () => {
    expect(fingerprint('cbd_live_abcd1234EFGH5678')).toMatch(/cbd_li…5678/);
  });
  it('short keys collapse', () => {
    expect(fingerprint('short')).toMatch(/^shor…$/);
  });
  it('rejects too-short and disallowed chars', () => {
    expect(isLikelyValidShape('too short')).toBe(false);
    expect(isLikelyValidShape('a'.repeat(40) + ' embedded space')).toBe(false);
    expect(isLikelyValidShape('a'.repeat(40))).toBe(true);
  });
  it('trims surrounding whitespace before validating', () => {
    expect(isLikelyValidShape('  ' + 'a'.repeat(20) + '  ')).toBe(true);
  });
});

describe('slash commands', () => {
  it('parses known commands', () => {
    expect(parseSlash('/help')?.command.name).toBe('help');
    expect(parseSlash('/docs chat')?.args).toBe('chat');
  });
  it('returns null for non-slash input', () => {
    expect(parseSlash('hello')).toBeNull();
    expect(parseSlash('  /unknown')).toBeNull();
  });
  it('suggests by prefix', () => {
    const out = suggestSlash('/d');
    expect(out.find((c) => c.name === 'docs')).toBeTruthy();
    expect(out.find((c) => c.name === 'help')).toBeFalsy();
  });
});

describe('plainPreview', () => {
  it('strips markdown', () => {
    expect(plainPreview('hello **bold** *italic* `code`')).toBe('hello bold italic code');
  });
  it('elides long output', () => {
    const long = 'a'.repeat(120);
    const out = plainPreview(long, 30);
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out.endsWith('…')).toBe(true);
  });
});

describe('renderMarkdown', () => {
  it('renders text as a fragment with no <script>', () => {
    const frag = renderMarkdown('hello <script>x</script>');
    const div = document.createElement('div');
    div.appendChild(frag);
    expect(div.textContent).toContain('hello');
    // The literal string is preserved as text, NOT executed.
    expect(div.querySelectorAll('script').length).toBe(0);
  });
  it('linkifies bare URLs', () => {
    const frag = renderMarkdown('see https://codebase.design');
    const div = document.createElement('div');
    div.appendChild(frag);
    expect(div.querySelector('a')?.getAttribute('href')).toBe('https://codebase.design');
  });
  it('renders inline code and bold', () => {
    const frag = renderMarkdown('a `b` **c**');
    const div = document.createElement('div');
    div.appendChild(frag);
    expect(div.querySelector('code')?.textContent).toBe('b');
    expect(div.querySelector('strong')?.textContent).toBe('c');
  });
  it('renders fenced code blocks', () => {
    const frag = renderMarkdown('```\nlet x = 1\n```');
    const div = document.createElement('div');
    div.appendChild(frag);
    expect(div.querySelector('pre code')?.textContent).toBe('let x = 1');
  });
  it('marks self-mentions', () => {
    const frag = renderMarkdown('hi @alice', new Set(['alice']));
    const div = document.createElement('div');
    div.appendChild(frag);
    expect(div.querySelector('.mention-self')?.textContent).toBe('@alice');
  });
});

describe('debounce', () => {
  it('coalesces calls', async () => {
    let n = 0;
    const inc = debounce(() => { n++; }, 10);
    inc(); inc(); inc();
    await new Promise((r) => setTimeout(r, 20));
    expect(n).toBe(1);
  });
});

describe('createStore', () => {
  it('emits on patch and skips no-ops', () => {
    const store = createStore({ a: 1, b: 'x' });
    let calls = 0;
    const off = store.subscribe(() => { calls++; });
    expect(calls).toBe(1); // initial sub fires once
    store.set({ a: 1 }); // no-op
    expect(calls).toBe(1);
    store.set({ a: 2 });
    expect(calls).toBe(2);
    expect(store.get().a).toBe(2);
    off();
  });
  it('accepts a function patch', () => {
    const store = createStore({ count: 0 });
    store.set((s) => ({ count: s.count + 1 }));
    expect(store.get().count).toBe(1);
  });
});
