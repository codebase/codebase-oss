import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startNarrationInterval, startOpeningNarration } from '../agent/nativeStream/narration.js';
import { glueNarrate, glueOpeningNarration, isGlueAvailable } from '../glue/glueClient.js';

vi.mock('../glue/glueClient.js', () => ({
  glueNarrate: vi.fn(),
  glueOpeningNarration: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
}));

describe('live narration activity batches', () => {
  const sendAll = vi.fn();
  const log = { warn: vi.fn(), debug: vi.fn() };
  let actions: Array<{ text: string; toolName: string }>;
  const add = (toolName: string, text: string) => actions.push({ toolName, text });
  const start = (options = {}) => startNarrationInterval({
    session: { appName: 'Platformer' },
    isFollowUp: false, sendAll, actionLog: actions, log,
    ...options,
  });
  const tick = () => vi.advanceTimersByTimeAsync(15_000);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.mocked(isGlueAvailable).mockReturnValue(true);
    vi.mocked(glueNarrate).mockResolvedValue('Reviewing the existing project.');
    actions = [];
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('does not create another bubble for consecutive inspection-only batches', async () => {
    start();
    add('read_file', 'Reading package.json');
    await tick();
    add('read_file', 'Reading main.js');
    add('search_files', 'Searching codebase');
    add('list_files', 'Listing files');
    await tick();
    await tick();
    expect(glueNarrate).toHaveBeenCalledTimes(1);
    expect(sendAll.mock.calls.filter(([type]) => type === 'narration-start')).toHaveLength(1);
    expect(actions).toEqual([]);
  });

  it('still narrates changes, tests, and inspection after a change', async () => {
    start();
    add('read_file', 'Reading main.js');
    await tick();
    add('write_file', 'Creating player.js: player controls');
    await tick();
    add('shell', 'Checking the build');
    await tick();
    add('read_file', 'Reading player.js');
    await tick();
    expect(glueNarrate).toHaveBeenCalledTimes(4);
    expect(vi.mocked(glueNarrate).mock.calls[1][0]).toEqual(['Creating player.js: player controls']);
    expect(vi.mocked(glueNarrate).mock.calls[1][1]).toMatchObject({ lastNarration: 'Reviewing the existing project.' });
  });

  it('preserves new activity while a narration is in flight without overlapping calls', async () => {
    let finish!: (text: string) => void;
    vi.mocked(glueNarrate).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    start();
    add('read_file', 'Reading main.js');
    await tick();
    add('edit_file', 'Editing main.js: jump controls');
    await tick();
    expect(glueNarrate).toHaveBeenCalledTimes(1);
    finish('Reviewing the existing project.');
    await Promise.resolve();
    expect(actions).toEqual([{ toolName: 'edit_file', text: 'Editing main.js: jump controls' }]);
    await tick();
    expect(vi.mocked(glueNarrate).mock.calls[1][0]).toEqual(['Editing main.js: jump controls']);
  });

  it('retries failed inspection narration without losing pending changes', async () => {
    vi.mocked(glueNarrate).mockRejectedValueOnce(new Error('offline'));
    start();
    add('read_file', 'Reading main.js');
    await tick();
    expect(actions).toHaveLength(1);
    add('edit_file', 'Editing main.js');
    await tick();
    expect(vi.mocked(glueNarrate).mock.calls[1][0]).toEqual(['Reading main.js', 'Editing main.js']);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(actions).toEqual([]);
  });

  it('does not suppress a retry when an inspection returned no narration', async () => {
    vi.mocked(glueNarrate).mockResolvedValueOnce(null);
    start();
    add('read_file', 'Reading main.js');
    await tick();
    add('read_file', 'Reading player.js');
    await tick();
    expect(glueNarrate).toHaveBeenCalledTimes(2);
  });

  it('starts inspection tracking afresh for each build', async () => {
    const first = start();
    add('read_file', 'Reading main.js');
    await tick();
    clearInterval(first!);
    start();
    add('read_file', 'Reading main.js');
    await tick();
    expect(glueNarrate).toHaveBeenCalledTimes(2);
  });

  it('streams one bubble for the review phase and still streams the next real change', async () => {
    vi.mocked(glueNarrate).mockImplementation(async (_batch, options) => {
      options?.onDelta?.('Updating your app.');
      return 'Updating your app.';
    });
    start();
    add('read_file', 'Reading main.js');
    await tick();
    add('list_files', 'Listing files');
    await tick();
    add('edit_file', 'Editing main.js');
    await tick();
    expect(sendAll.mock.calls.filter(([type]) => type === 'narration-start')).toHaveLength(2);
    expect(sendAll.mock.calls.filter(([type]) => type === 'narration-delta')).toHaveLength(2);
    expect(sendAll.mock.calls.filter(([type]) => type === 'narration')).toHaveLength(2);
  });

  it('does no work when Glue is unavailable or there is no activity', async () => {
    vi.mocked(isGlueAvailable).mockReturnValue(false);
    expect(start()).toBeNull();
    vi.mocked(isGlueAvailable).mockReturnValue(true);
    start();
    await tick();
    expect(glueNarrate).not.toHaveBeenCalled();
  });

  it('passes the opening update as history instead of narrating independently', async () => {
    start({ openingNarration: Promise.resolve('Reviewing your current book list.') });
    add('read_file', 'Reading shelf.tsx');
    await tick();
    expect(vi.mocked(glueNarrate).mock.calls[0][1]).toMatchObject({
      lastNarration: 'Reviewing your current book list.',
    });
  });

  it('drops an opening update that resolves after build cleanup', async () => {
    let finish!: (text: string) => void;
    vi.mocked(glueOpeningNarration).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const pending = startOpeningNarration({ session: {}, isFollowUp: true, sendAll, log, signal: controller.signal });
    controller.abort();
    finish('Reviewing your project.');
    await pending;
    expect(sendAll).not.toHaveBeenCalled();
  });

  it('closes an in-flight bubble at cleanup and never emits its obsolete deltas or final', async () => {
    let finish!: (text: string) => void;
    let delta!: (text: string) => void;
    vi.mocked(glueNarrate).mockImplementationOnce((_batch, options) => {
      delta = options!.onDelta;
      delta('Reviewing');
      return new Promise(resolve => { finish = resolve; });
    });
    const controller = new AbortController();
    start({ signal: controller.signal });
    add('read_file', 'Reading shelf.tsx');
    await tick();
    controller.abort();
    const atCleanup = [...sendAll.mock.calls];
    expect(atCleanup.at(-1)).toEqual(['narration', { text: '' }]);
    delta(' old project files');
    finish('Reviewing old project files.');
    await Promise.resolve();
    await tick();
    expect(sendAll.mock.calls).toEqual(atCleanup);
    expect(glueNarrate).toHaveBeenCalledTimes(1);
  });

  it('does not start another narrator after cleanup while waiting for the opening', async () => {
    let finish!: (text: string) => void;
    const controller = new AbortController();
    start({ signal: controller.signal, openingNarration: new Promise(resolve => { finish = resolve; }) });
    add('read_file', 'Reading shelf.tsx');
    await tick();
    controller.abort();
    finish('Reviewing your project.');
    await Promise.resolve();
    expect(glueNarrate).not.toHaveBeenCalled();
    expect(sendAll).not.toHaveBeenCalled();
  });

  it('gives both narrators the customer request, not enriched builder instructions', async () => {
    const session = { appName: 'Shelf', lastFollowUpPrompt: 'Add search books' };
    vi.mocked(glueOpeningNarration).mockResolvedValueOnce('Adding book search.');
    const openingNarration = startOpeningNarration({ session, isFollowUp: true, sendAll, log });
    start({ session, isFollowUp: true, openingNarration });
    add('edit_file', 'Editing shelf.tsx');
    await tick();
    expect(glueOpeningNarration).toHaveBeenCalledWith(expect.objectContaining({ followUpPrompt: 'Add search books' }));
    expect(glueNarrate).toHaveBeenCalledWith(['Editing shelf.tsx'], expect.objectContaining({ followUpPrompt: 'Add search books' }));
  });
});
