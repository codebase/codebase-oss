# DOX: Backend Providers

## Purpose

- Own LLM provider adapters, registry defaults, model metadata, streaming capabilities, and provider-specific request/response normalization.

## Local Contracts

- Provider adapters must not log API keys or raw credentials.
- Streaming and tool-call normalization must preserve provider-specific deltas without corrupting agent event order.
- Registry defaults should be explicit about model ids, context limits, pricing assumptions, and feature support.
- The stable `d4f` ID serves in-house Qwen Flash Next. Preserve historical IDs; do not infer the served model from an alias. Cloud Qwen 3.8 pricing differs between US and International deployments.
- The separate Codebase Qwen picker option is hidden. Healthy official APIs are primary; explicit curated model selections use same-model OpenRouter backups. Auto retains its cross-model recovery policy. GLM 5.3 and premium Qwen use OpenRouter. Official Alibaba supplies cloud Flash because the corresponding OpenRouter route lacks ZDR. OpenRouter requires supported parameters, denied data collection, ZDR and per-model price ceilings; wholesale estimates include the Standard 5.5% purchase fee and omit unverified cache discounts.

## Work Guidance

- Keep provider-specific quirks inside adapters.
- Add tests for model lookup, default params, stream parsing, and failure handling when changing registry behavior.

## Verification

- Run backend provider tests and any chat/provider smoke scripts relevant to the changed provider.

## Child DOX Index

- No child DOX files yet.
