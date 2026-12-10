# Changelog

## 0.1.0 — 2026-12-10

- First package release as `@mindwebs/oneshot`, extracted from `broker-portal-be/src/lib/script-runner` (no behaviour change).
- ESM only (`"type": "module"`), Node >= 22.12 (its dependencies `commander` 15 and `@clack/prompts` 1 are ESM only).
  CommonJS projects load it through Node's `require(esm)`.
- MIT license. Installed from the public git repo by tag (no npm registry).
- Commits `package-lock.json` (made with npm 11). Without it, npm 10.9.0 crashes on the vitest/vite peer chain during the
  `prepare` build of a git install.
- Ships `AGENT.md`: setup steps for an AI agent adding the runner to a project.
