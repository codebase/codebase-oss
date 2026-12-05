import { execFileSync, execSync, spawn } from 'child_process';

/**
 * Route production sandbox operations through the operator-installed gate.
 * Local development keeps using the Docker CLI directly.
 */
export function dockerInvocation(args, environment = process.env) {
  const wrapper = environment.SANDBOX_DOCKER_WRAPPER?.trim();
  if (wrapper) {
    return { command: 'sudo', args: ['-n', wrapper, ...args] };
  }
  return { command: 'docker', args };
}

export function execDockerSync(args, options) {
  const invocation = dockerInvocation(args);
  if (invocation.command === 'docker') {
    return execSync(`docker ${args.map((arg) => JSON.stringify(arg)).join(' ')}`, options);
  }
  return execFileSync(invocation.command, invocation.args, options);
}

export function spawnDocker(args, options) {
  const invocation = dockerInvocation(args);
  return spawn(invocation.command, invocation.args, options);
}

/**
 * The `-v host:/build` value for a sandbox container. Docker splits the -v
 * spec on ':', so a host path containing one is misread as `src:dst:mode`
 * (`invalid mode: /build`). The production gate only admits `-v`, not
 * `--mount`, so such paths are refused here with a clear error instead.
 */
export function bindMountArg(hostPath, containerPath = '/build') {
  const host = String(hostPath ?? '');
  if (!host || host.includes(':') || /[\0\r\n]/.test(host)) {
    const error = new Error(`Refusing to mount project path into the sandbox: ${JSON.stringify(host)} contains ':' or a control character`);
    error.code = 'UNSAFE_MOUNT_PATH';
    throw error;
  }
  return `${host}:${containerPath}`;
}

/**
 * @swc/core >= 1.16 ships its addon as a compressed carrier that materializes
 * the real .node into $HOME/.cache and dlopens it there. Sandbox HOME is the
 * noexec /tmp tmpfs, so every Vite/SWC config failed with "Failed to load
 * native binding". Point the carrier at the exec-capable project mount, inside
 * node_modules so it is ignored, never published, and swept with build caches.
 */
export const SWC_NATIVE_CACHE_ENV = 'SWC_NATIVE_BINDING_CACHE=/build/node_modules/.cache/swc-native';
