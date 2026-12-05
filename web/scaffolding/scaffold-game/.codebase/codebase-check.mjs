#!/usr/bin/env node
// codebase:check entry. The runner and its rule modules live once in
// web/scaffolding/_kit/check and are copied to .codebase/check/ when a
// project is created; this project's manifest (check.rules) says which
// rules run. Edit the kit, not this file.
import { run } from './check/runner.mjs';

const { exitCode } = await run({ root: new URL('..', import.meta.url), argv: process.argv.slice(2) });
if (exitCode) process.exit(exitCode);
