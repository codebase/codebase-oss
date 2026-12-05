/**
 * Exercises scripts/backup-all.sh and scripts/escrow-runtime-env.sh end to
 * end with a fake `docker` on PATH: volumes are directories under a fixture
 * root, `docker run … tar` really tars them, containers are "not running"
 * so the Convex path is skipped. Proves: snapshots land, excludes apply,
 * the host projects directory the PM2 backend writes to is captured, the
 * drill restores and records, failures page Discord through a fake `curl`,
 * and escrow round-trips.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-backup-'));
  const volumes = path.join(root, 'volumes');
  const backups = path.join(root, 'backups');
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin, { recursive: true });

  // Two "volumes" with customer source and regenerable junk.
  const gp = path.join(volumes, 'generated_projects', 'customer', 'app-1');
  await fs.mkdir(path.join(gp, 'src'), { recursive: true });
  await fs.mkdir(path.join(gp, 'node_modules', 'react'), { recursive: true });
  await fs.writeFile(path.join(gp, 'src', 'App.tsx'), 'export default 1;\n');
  await fs.writeFile(path.join(gp, 'node_modules', 'react', 'index.js'), 'x'.repeat(5000));
  await fs.mkdir(path.join(volumes, 'trailbase_data'), { recursive: true });
  await fs.writeFile(path.join(volumes, 'trailbase_data', 'main.db'), 'sqlite-bytes');

  // Host directory the PM2 backend writes to (GENERATED_PROJECTS_DIR).
  const projects = path.join(root, 'host', 'generated-projects');
  const hp = path.join(projects, 'user-1', 'app-2');
  await fs.mkdir(path.join(hp, 'src'), { recursive: true });
  await fs.mkdir(path.join(hp, '.next'), { recursive: true });
  await fs.mkdir(path.join(hp, 'node_modules', 'next'), { recursive: true });
  await fs.writeFile(path.join(hp, 'src', 'page.tsx'), 'export default 2;\n');
  await fs.writeFile(path.join(hp, '.next', 'BUILD_ID'), 'abc');
  await fs.writeFile(path.join(hp, 'node_modules', 'next', 'index.js'), 'x'.repeat(5000));

  // Fake curl: record the webhook call instead of sending it.
  const curlLog = path.join(root, 'curl.log');
  await fs.writeFile(path.join(bin, 'curl'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${curlLog}"
`);
  await fs.chmod(path.join(bin, 'curl'), 0o755);

  // Fake docker: `volume inspect NAME` succeeds if the dir exists;
  // `run … -v NAME:/src:ro -v OUT:/out alpine sh -c "tar …"` runs the tar
  // locally against the dir; `ps` lists no containers.
  await fs.writeFile(path.join(bin, 'docker'), `#!/usr/bin/env bash
set -e
VOLROOT="${volumes}"
case "$1" in
  volume) [ -d "$VOLROOT/$3" ] ;;
  ps) exit 0 ;;
  run)
    src=""; out=""; cmd=""
    while [ $# -gt 0 ]; do
      case "$1" in
        -v) case "$2" in
              *:/src:ro) src="$VOLROOT/\${2%%:*}" ;;
              *:/out) out="\${2%%:*}" ;;
            esac; shift 2 ;;
        sh) cmd="$3"; break ;;
        *) shift ;;
      esac
    done
    cmd="\${cmd//\\/out/$out}"
    cmd="\${cmd//-C \\/src/-C $src}"
    bash -c "$cmd" ;;
  *) echo "fake docker: unsupported $*" >&2; exit 1 ;;
esac
`);
  await fs.chmod(path.join(bin, 'docker'), 0o755);
  return { root, volumes, backups, bin, projects, curlLog };
}

const NO_PROJECTS = '/nonexistent/generated-projects';

function run(script, args, env, cwd) {
  return spawnSync('bash', [path.join(SCRIPTS, script), ...args], {
    cwd,
    env: { ...process.env, ...env, PATH: `${env.PATH}:${process.env.PATH}` },
    encoding: 'utf8',
  });
}

test('snapshots every present volume, drops regenerable junk, skips absent containers, and drills', async () => {
  const { root, backups, bin, curlLog } = await fixture();
  try {
    const env = {
      PATH: bin, BACKUP_DIR: backups, PROJECTS_DIR: NO_PROJECTS,
      DISCORD_ALERTS_WEBHOOK_URL: 'https://discord.invalid/hook',
      VOLUMES: 'generated_projects trailbase_data missing_volume',
    };
    const result = run('backup-all.sh', ['--verify'], env, root);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    await assert.rejects(fs.access(curlLog), 'a successful run must not page');

    const tars = (await fs.readdir(path.join(backups, 'volumes'))).sort();
    assert.equal(tars.length, 2, tars.join(','));
    assert.ok(tars[0].startsWith('generated_projects-'));
    assert.ok(tars[1].startsWith('trailbase_data-'));
    assert.match(result.stdout, /skip host_generated_projects/);
    assert.match(result.stdout, /skip missing_volume/);
    assert.match(result.stdout, /skip convex \(container/);

    const listing = execFileSync('tar', ['tzf', path.join(backups, 'volumes', tars[0])], { encoding: 'utf8' });
    assert.match(listing, /customer\/app-1\/src\/App\.tsx/);
    assert.doesNotMatch(listing, /node_modules/);

    assert.match(result.stdout, /drill: generated_projects restored/);
    assert.match(result.stdout, /drill PASSED/);
    const log = await fs.readFile(path.join(backups, 'drills.log'), 'utf8');
    assert.match(log, /drill PASS/);
    assert.match(result.stderr, /no KEK escrow/);
    assert.match(result.stderr, /LOCAL ONLY/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('backs up the host projects directory without regenerable artifacts', async () => {
  const { root, backups, bin, projects } = await fixture();
  try {
    const env = { PATH: bin, BACKUP_DIR: backups, PROJECTS_DIR: projects, DISCORD_ALERTS_WEBHOOK_URL: '', VOLUMES: 'missing_volume' };
    const result = run('backup-all.sh', ['--verify'], env, root);
    assert.equal(result.status, 0, result.stdout + result.stderr);

    const tars = await fs.readdir(path.join(backups, 'volumes'));
    assert.equal(tars.length, 1, tars.join(','));
    assert.ok(tars[0].startsWith('host_generated_projects-'));
    const listing = execFileSync('tar', ['tzf', path.join(backups, 'volumes', tars[0])], { encoding: 'utf8' });
    assert.match(listing, /user-1\/app-2\/src\/page\.tsx/);
    assert.doesNotMatch(listing, /node_modules/);
    assert.doesNotMatch(listing, /\.next/);
    assert.match(result.stdout, /drill: host_generated_projects restored/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('--verify-only drills the latest snapshots without taking new ones, and fails on a corrupt archive', async () => {
  const { root, backups, bin, curlLog } = await fixture();
  try {
    const env = {
      PATH: bin, BACKUP_DIR: backups, PROJECTS_DIR: NO_PROJECTS,
      DISCORD_ALERTS_WEBHOOK_URL: 'https://discord.invalid/hook', VOLUMES: 'generated_projects',
    };
    assert.equal(run('backup-all.sh', [], env, root).status, 0);
    const before = await fs.readdir(path.join(backups, 'volumes'));
    const ok = run('backup-all.sh', ['--verify-only'], env, root);
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(await fs.readdir(path.join(backups, 'volumes')), before);

    await fs.writeFile(path.join(backups, 'volumes', before[0]), 'not a tarball');
    const bad = run('backup-all.sh', ['--verify-only'], env, root);
    assert.equal(bad.status, 2);
    assert.match(await fs.readFile(path.join(backups, 'drills.log'), 'utf8'), /drill FAIL/);

    // The failure paged Discord once, naming the exit code and the failed step.
    const calls = (await fs.readFile(curlLog, 'utf8')).trim().split('\n');
    assert.equal(calls.length, 1, calls.join('\n'));
    assert.match(calls[0], /https:\/\/discord\.invalid\/hook/);
    assert.match(calls[0], /exit 2/);
    assert.match(calls[0], /drill generated_projects/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('escrow round-trips the runtime env and refuses to run without a passphrase', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-escrow-'));
  try {
    const runtimeEnv = path.join(root, 'runtime.env');
    await fs.writeFile(runtimeEnv, 'SECRETS_MASTER_KEK=abc123\nOTHER=1\n');
    const escrow = path.join(root, 'escrow', 'runtime.env.enc');
    const base = { PATH: process.env.PATH, RUNTIME_ENV: runtimeEnv, ESCROW_FILE: escrow };

    const noPass = run('escrow-runtime-env.sh', [], base, root);
    assert.equal(noPass.status, 1);

    const wrote = run('escrow-runtime-env.sh', [], { ...base, ESCROW_PASSPHRASE: 'correct horse' }, root);
    assert.equal(wrote.status, 0, wrote.stderr);
    const cipher = await fs.readFile(escrow);
    assert.doesNotMatch(cipher.toString('latin1'), /abc123/);

    const read = run('escrow-runtime-env.sh', ['--decrypt'], { ...base, ESCROW_PASSPHRASE: 'correct horse' }, root);
    assert.equal(read.stdout, 'SECRETS_MASTER_KEK=abc123\nOTHER=1\n');
    const wrong = run('escrow-runtime-env.sh', ['--decrypt'], { ...base, ESCROW_PASSPHRASE: 'wrong' }, root);
    assert.notEqual(wrong.status, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
