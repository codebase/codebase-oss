import { describe, expect, it } from 'vitest';
import { dockerInvocation } from '../lib/sandboxDocker.js';

describe('sandbox Docker invocation', () => {
  it('uses the local Docker CLI when no production gate is configured', () => {
    expect(dockerInvocation(['info'], {})).toEqual({ command: 'docker', args: ['info'] });
  });

  it('uses the configured root-owned gate without exposing the Docker socket', () => {
    expect(dockerInvocation(['network', 'inspect', 'preview-net'], {
      SANDBOX_DOCKER_WRAPPER: '/usr/local/sbin/codebase-sandbox-docker',
    })).toEqual({
      command: 'sudo',
      args: ['-n', '/usr/local/sbin/codebase-sandbox-docker', 'network', 'inspect', 'preview-net'],
    });
  });
});
