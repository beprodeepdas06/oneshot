# Changelog

## 0.1.0 — 2026-12-10

- First package release as `@mindwebs/oneshot`, extracted from `broker-portal-be/src/lib/script-runner` (no behaviour change).
- ESM only (`"type": "module"`), Node >= 22.12 (its dependencies `commander` 15 and `@clack/prompts` 1 are ESM only).
  CommonJS projects load it through Node's `require(esm)`.
- Ships `AGENT.md`: setup steps for an AI agent adding the runner to a project.
