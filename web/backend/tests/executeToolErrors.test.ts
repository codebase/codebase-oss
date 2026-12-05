/**
 * execute tool — error classification.
 *
 * secure-exec reports sandbox failures two ways: run() resolves with
 * { code, errorMessage } for limit/permission failures inside the isolate,
 * and rejects for parse errors. The messages below are the ones the real
 * runtime produces (CPU limit, EACCES, V8 heap-death signal, parse error).
 */
import { describe, it, expect, vi } from 'vitest';

// A plain function rather than vi.fn(): vitest fails the test when a mock
// function's implementation throws, even though the handler catches it.
let runImpl: () => Promise<unknown> = async () => undefined;
vi.mock('secure-exec', () => ({
  NodeRuntime: class { run() { return runImpl(); } },
  createNodeDriver: () => ({}),
  createNodeRuntimeDriverFactory: () => ({}),
}));

const { createToolHandlers } = await import('../agent/toolHandlers.js');

const execute = () => createToolHandlers('/tmp').execute({ code: 'x' });

describe('execute error classification', () => {
  it.each([
    ['memory limit (isolate killed by V8 heap death)', { code: 1, errorMessage: 'V8 runtime process killed by signal SIGTRAP' }, 'memory_limit'],
    ['memory limit mentioning "allowed"', { code: 1, errorMessage: 'RangeError: memory limit exceeded; allowed 64MB' }, 'memory_limit'],
    ['CPU time limit', { code: 124, errorMessage: 'CPU time limit exceeded' }, 'cpu_limit'],
    ['permission denied', { code: 1, errorMessage: "EACCES: permission denied, open '/etc/passwd'" }, 'permission_denied'],
    ['plain runtime error mentioning "allow"', { code: 1, errorMessage: 'ReferenceError: allowList is not defined' }, 'runtime_error'],
  ])('classifies a %s result', async (_label, result, expected) => {
    runImpl = async () => result;
    const out = await execute();
    expect(out).toMatch(new RegExp(`^Error \\(${expected}\\): `));
    expect(out).toContain(result.errorMessage);
  });

  it.each([
    ['parse error', () => new Error('Parse error @:1:1'), 'syntax_error'],
    ['SyntaxError', () => new SyntaxError('Unexpected token )'), 'syntax_error'],
    ['heap exhaustion', () => new Error('Reached heap limit: out of memory'), 'memory_limit'],
    ['CPU timeout', () => new Error('Script execution timed out.'), 'cpu_limit'],
    ['EPERM', () => new Error('EPERM: operation not permitted'), 'permission_denied'],
  ])('classifies a thrown %s', async (_label, makeErr, expected) => {
    runImpl = async () => { throw makeErr(); };
    expect(await execute()).toMatch(new RegExp(`^Error \\(${expected}\\): `));
  });

  it('returns the exported value for a successful run', async () => {
    runImpl = async () => ({ code: 0, exports: { sum: 3 } });
    expect(await execute()).toMatch(/^\{\n {2}"sum": 3\n\}\n\nExecution time: /);
  });

  it('explains how to return data when nothing was exported', async () => {
    runImpl = async () => ({ code: 0, exports: undefined });
    expect(await execute()).toMatch(/^\(no value returned — assign to module\.exports to return data\)/);
  });
});
