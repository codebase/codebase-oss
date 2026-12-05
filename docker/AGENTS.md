# DOX: Docker

## Purpose

- Own container images, compose fragments, and runtime assets for infrastructure dependencies.

## Ownership

- Application container behavior under `web/` is owned by `web/AGENTS.md` unless the file lives here.
- Deployment orchestration is owned by `deploy/AGENTS.md`.

## Local Contracts

- Do not bake secrets into images.
- Keep image changes deterministic and pin external base images or package sources when practical.
- Document exposed ports, mounted volumes, and required environment variables in the same change that introduces them.

## Work Guidance

- Minimize image layers that copy the full repo unless the build requires it.
- Keep generated/runtime data out of source control.

## Verification

- For Dockerfile edits, run the narrowest available `docker build` or document why it was not run.
- For shell entrypoints, run `bash -n` when applicable.

## Child DOX Index

- No child DOX files yet.
