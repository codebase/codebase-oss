/**
 * scaffold-vanilla store contract (production 2026-10-02): `createStore()
 * .subscribe(fn)` calls `fn` synchronously before it returns. The first two
 * first builds under the file budget (d3787fb5, 903613d3) subscribed at the
 * top of a page's render function and referenced a `const` handler (TDZ
 * ReferenceError) or a not-yet-assigned element (`undefined.replaceChildren`)
 * from the subscriber; the four builds before them subscribed last. The
 * contract has to be stated where the model reads rules, and the scaffold's
 * own example page has to keep demonstrating it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { buildSystemPrompt } from '../agent/systemPrompt.js';

const SCAFFOLD = path.resolve(__dirname, '..', '..', 'scaffolding', 'scaffold-vanilla');

let root: string;
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vanilla-subscribe-')));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('vanilla store subscribe order', () => {
  it('the system prompt states that subscribe fires synchronously and belongs last', async () => {
    const prompt = await buildSystemPrompt({
      projectRoot: root,
      scaffoldId: 'scaffold-vanilla',
      userPrompt: 'A habit tracker with daily streaks and a weekly progress chart',
      backendToolsAvailable: false,
    });
    const block = prompt.slice(prompt.indexOf('## This project'), prompt.indexOf('## Scaffold Facts'));
    expect(block).toMatch(/`createStore\(\)\.subscribe\(fn\)` calls `fn` synchronously before it returns/);
    expect(block).toMatch(/call `subscribe` as the last statement/);
    expect(block).toMatch(/return the unsubscribe as the disposer/);
    expect(block).toMatch(/throws on first load/);
  });

  it('the other scaffolds do not inherit the vanilla store rule', async () => {
    const prompt = await buildSystemPrompt({
      projectRoot: root,
      scaffoldId: 'scaffold-react',
      userPrompt: 'A habit tracker',
      backendToolsAvailable: false,
    });
    expect(prompt).not.toMatch(/\.subscribe\(fn\)` calls `fn` synchronously/);
  });

  it('RULES.md records the incident under Framework Gotchas', async () => {
    const rules = await fs.readFile(path.join(SCAFFOLD, 'RULES.md'), 'utf8');
    const gotchas = rules.slice(rules.indexOf('## Framework Gotchas'), rules.indexOf('## Verification'));
    expect(gotchas).toContain('**`store.subscribe()` runs the listener immediately.**');
    expect(gotchas).toMatch(/last statement of `render\(container\)`/);
    expect(gotchas).toMatch(/before initialization/);
  });

  it('the store keeps the synchronous first notification the rule describes', async () => {
    const store = await fs.readFile(path.join(SCAFFOLD, 'src', 'store.js'), 'utf8');
    const subscribe = store.slice(store.indexOf('subscribe(fn)'));
    expect(subscribe).toMatch(/subscribers\.add\(fn\);\s*\n\s*\/\/ Fire once with current state/);
    expect(subscribe).toMatch(/try \{ fn\(state\); \}/);
  });

  it('the example page subscribes after everything its subscriber uses exists', async () => {
    const counter = await fs.readFile(path.join(SCAFFOLD, 'src', 'pages', 'counter.js'), 'utf8');
    const renderDefined = counter.indexOf('const render = (state) =>');
    const subscribed = counter.indexOf('const unsubscribe = store.subscribe(');
    expect(renderDefined).toBeGreaterThan(-1);
    expect(subscribed).toBeGreaterThan(renderDefined);
    // Nothing but the disposer follows the subscription.
    const tail = counter.slice(subscribed).replace(/\/\/.*$/gm, '');
    expect(tail).toMatch(/^\s*const unsubscribe = store\.subscribe\([\s\S]*?\}\);\s*return unsubscribe;\s*\}\s*$/);
  });
});
