# .codebase/ — build contract (GUARDED)

## Purpose
Machine-readable build/preview contract and the security gate.

## Ownership
GUARDED — do not edit. Read by the validator, the preview runner, and the secrets check.

## Local Contracts
- `scaffold-manifest.json` — framework, build/preview commands, and the editable/guarded file lists. The pipeline trusts this; don't contradict it.
- `codebase-check.mjs` — hard-fails the build if a secret/private key appears in client code. It is a gate, not advice.
