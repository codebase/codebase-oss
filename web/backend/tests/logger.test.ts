import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Capture console output per test. Must import fresh with reset env.
async function loadLogger(env: Record<string, string | undefined> = {}) {
  vi.resetModules();
  const prev: Record<string, string | undefined> = {
    LOG_LEVEL: process.env.LOG_LEVEL,
    LOG_FORMAT: process.env.LOG_FORMAT,
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const mod = await import('../lib/logger.js');
  return { mod, restore: () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }};
}

function captureConsole() {
  const lines: { stream: string; line: string }[] = [];
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((l: any) => lines.push({ stream: 'log', line: String(l) })),
    vi.spyOn(console, 'warn').mockImplementation((l: any) => lines.push({ stream: 'warn', line: String(l) })),
    vi.spyOn(console, 'error').mockImplementation((l: any) => lines.push({ stream: 'error', line: String(l) })),
  ];
  return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

describe('structured logger', () => {
  let cap: ReturnType<typeof captureConsole>;
  beforeEach(() => { cap = captureConsole(); });
  afterEach(() => { cap.restore(); });

  it('emits JSON with timestamp, level, module, msg, and merged fields', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'info', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('TestMod');
      log.info('hello', { foo: 'bar' });
      const rec = JSON.parse(cap.lines[0].line);
      expect(rec.level).toBe('info');
      expect(rec.module).toBe('TestMod');
      expect(rec.msg).toBe('hello');
      expect(rec.foo).toBe('bar');
      expect(typeof rec.ts).toBe('string');
    } finally { restore(); }
  });

  it('respects LOG_LEVEL filter (warn suppresses debug/info)', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'warn', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M');
      log.debug('d');
      log.info('i');
      log.warn('w');
      log.error('e');
      expect(cap.lines).toHaveLength(2);
      expect(JSON.parse(cap.lines[0].line).level).toBe('warn');
      expect(JSON.parse(cap.lines[1].line).level).toBe('error');
    } finally { restore(); }
  });

  it('routes error to stderr, others to stdout', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'debug', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M');
      log.info('i');
      log.warn('w');
      log.error('e');
      const streams = cap.lines.map((l) => l.stream);
      expect(streams).toEqual(['log', 'warn', 'error']);
    } finally { restore(); }
  });

  it('child() merges bound context into every call', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'info', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M').child({ sessionId: 's1', correlationId: 'c1' });
      log.info('first');
      log.info('second', { extra: 1 });
      const r0 = JSON.parse(cap.lines[0].line);
      const r1 = JSON.parse(cap.lines[1].line);
      expect(r0.sessionId).toBe('s1');
      expect(r0.correlationId).toBe('c1');
      expect(r1.sessionId).toBe('s1');
      expect(r1.extra).toBe(1);
    } finally { restore(); }
  });

  it('per-call meta overrides bound context fields', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'info', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M').child({ sessionId: 's1' });
      log.info('x', { sessionId: 's2' });
      expect(JSON.parse(cap.lines[0].line).sessionId).toBe('s2');
    } finally { restore(); }
  });

  it('withRequestContext injects fields into logs in the same async chain', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'info', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M');
      await mod.withRequestContext({ correlationId: 'cid-123', userId: 'u1' }, async () => {
        await Promise.resolve();
        log.info('inside');
      });
      log.info('outside');
      const inside = JSON.parse(cap.lines[0].line);
      const outside = JSON.parse(cap.lines[1].line);
      expect(inside.correlationId).toBe('cid-123');
      expect(inside.userId).toBe('u1');
      expect(outside.correlationId).toBeUndefined();
    } finally { restore(); }
  });

  it('bound child context overrides ambient request context for same key', async () => {
    const { mod, restore } = await loadLogger({ LOG_LEVEL: 'info', LOG_FORMAT: 'json' });
    try {
      const log = mod.createLogger('M');
      await mod.withRequestContext({ sessionId: 'ambient' }, async () => {
        log.child({ sessionId: 'bound' }).info('x');
      });
      expect(JSON.parse(cap.lines[0].line).sessionId).toBe('bound');
    } finally { restore(); }
  });
});
