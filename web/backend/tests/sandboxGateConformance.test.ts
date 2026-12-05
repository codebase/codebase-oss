/**
 * Production routes every docker call through a root-owned gate
 * (/usr/local/sbin/codebase-sandbox-docker, operator-installed, not in this
 * repo) that admits only an allowlisted `run` shape and denies anything else
 * with exit 64. The gate is not updated with releases, so a flag added here
 * that the gate does not know silently breaks the tool in production: the
 * shell tool shipped `--init` on 2026-09-30 and every production shell call
 * was denied until 2026-10-02, with builds ending on tool-error spirals.
 *
 * `validateRun` below is a port of the gate's validate_run (Aug 25 build).
 * Keep it in step with the installed gate, not the other way round.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore — plain JS module
import { buildAgentShellDockerArgs } from '../agent/agentShellSandbox.js';

const PROJECT_ROOT = '/srv/codebase/generated-projects';

export function validateRun(argv: string[], { realpath = (p: string) => p } = {}): string | null {
  const a = [...argv];
  if (a.shift() !== 'run') return 'not a run';
  let sawName = false; let sawMount = false; let sawImage = false;
  while (a.length) {
    const flag = a[0];
    const value = a[1];
    const take2 = (ok: boolean, why: string) => { if (a.length < 2 || !ok) throw new Error(why); a.splice(0, 2); };
    try {
      switch (flag) {
        case '--rm': case '--read-only': a.shift(); break;
        case '--name': take2(/^codebase-(install|check|build|preview|shell)-[A-Za-z0-9_.-]+$/.test(value), `name ${value}`); sawName = true; break;
        case '--memory': take2(/^[0-9]+[mMgG]$/.test(value), `memory ${value}`); break;
        case '--cpus': take2(/^[0-9]+(\.[0-9]+)?$/.test(value), `cpus ${value}`); break;
        case '--pids-limit': take2(/^[0-9]+$/.test(value), `pids ${value}`); break;
        case '--tmpfs': take2(/^\/tmp(:[A-Za-z0-9_=,.-]+)?$/.test(value) || /^\/home\/builder\/\.npm(:[A-Za-z0-9_=,.-]+)?$/.test(value), `tmpfs ${value}`); break;
        case '--network': take2(['build-net', 'preview-net', 'none'].includes(value), `network ${value}`); break;
        case '--user': take2(value === 'node' || /^[0-9]+:[0-9]+$/.test(value), `user ${value}`); break;
        case '--cap-drop': take2(value === 'ALL', 'cap-drop'); break;
        case '--security-opt': take2(value === 'no-new-privileges', 'security-opt'); break;
        case '-e': take2(/^[A-Za-z_][A-Za-z0-9_]*=/.test(value) && !/[\r\n]/.test(value), `env ${value}`); break;
        case '-v': {
          const ok = value?.endsWith(':/build') && realpath(value.slice(0, -'/build'.length - 1)).startsWith(PROJECT_ROOT + '/');
          take2(!!ok, `mount ${value}`); sawMount = true; break;
        }
        case '-w': take2((value === '/build' || /^\/build\/[A-Za-z0-9_./-]+$/.test(value)) && !value.includes('..'), `workdir ${value}`); break;
        case '-p': take2(/^127\.0\.0\.1:[0-9]{1,5}:3000$/.test(value), `port ${value}`); break;
        default: {
          // Anything else must be the image; an unknown flag lands here and is denied.
          if (!/^codebase-build-sandbox(:[A-Za-z0-9_.-]+)?$/.test(flag)) return `unknown flag or image: ${flag}`;
          sawImage = true;
          a.shift();
          if (!sawName || !sawMount || !sawImage) return 'missing name, mount or image';
          if (a.length !== 3) return `expected shell + -c + script, got ${a.length} args`;
          const shellOk = (a[0] === 'sh' && a[1] === '-c') || (a[0] === 'bash' && a[1] === '-lc');
          if (!shellOk) return `shell ${a[0]} ${a[1]}`;
          if (!a[2]) return 'empty command';
          return null;
        }
      }
    } catch (err) {
      return (err as Error).message;
    }
  }
  return 'no image';
}

describe('production sandbox Docker gate conformance', () => {
  const realpath = (p: string) => p; // the generated-projects path is already canonical here

  it('admits the agent shell container exactly as the gate is installed', () => {
    const args = buildAgentShellDockerArgs({
      projectRoot: `${PROJECT_ROOT}/user@example.com/habit-tracker-1234abcd`,
      command: 'npm run codebase:check',
      containerName: 'codebase-shell-abc123-xyz',
    });
    expect(validateRun(args, { realpath })).toBeNull();
  });

  it('the port denies what the gate denies', () => {
    const base = ['run', '--rm', '--name', 'codebase-shell-a', '-v', `${PROJECT_ROOT}/u/p:/build`, '-w', '/build'];
    expect(validateRun([...base, 'codebase-build-sandbox:latest', 'bash', '-lc', 'true'], { realpath })).toBeNull();
    expect(validateRun([...base.slice(0, 2), '--init', ...base.slice(2), 'codebase-build-sandbox:latest', 'bash', '-lc', 'true'], { realpath })).toMatch(/unknown flag/);
    expect(validateRun([...base, 'ubuntu:latest', 'bash', '-lc', 'true'], { realpath })).toMatch(/unknown flag or image/);
    expect(validateRun([...base, 'codebase-build-sandbox:latest', 'bash', '-c', 'true'], { realpath })).toMatch(/shell/);
    expect(validateRun(['run', '--rm', '--name', 'codebase-shell-a', '-v', '/etc:/build', '-w', '/build', 'codebase-build-sandbox', 'sh', '-c', 'id'], { realpath })).toMatch(/mount/);
    expect(validateRun([...base, '--network', 'host', 'codebase-build-sandbox', 'sh', '-c', 'id'], { realpath })).toMatch(/network/);
  });
});
