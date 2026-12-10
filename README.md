# @mindwebs/oneshot

A small framework for one-off scripts (seeds, migrations, backfills). A project registers **plugins** (dependencies
such as a database) and **scripts** (each naming the plugins it `uses`). The runner starts only the plugins a script
needs, runs scripts in order, supports dry runs and named sequences, records an audit, and returns an exit code.

```
npm run oneshot                        # interactive menu (dry run preselected, confirm defaults to No)
npm run oneshot -- list                # scripts and sequences; connects nothing
npm run oneshot -- run <names...> [--dry-run] [--continue-on-error]
npm run oneshot -- run-sequence <name> [--dry-run] [--continue-on-error]
npm run oneshot -- history [script] [--limit 20]
```

## Install

From the git repo (no registry needed; `prepare` builds `dist/` on install):

```bash
npm i git+ssh://git@github.com/beprodeepdas06/oneshot.git#v0.1.0
# or, without a GitHub SSH key (CI, servers):
npm i github:beprodeepdas06/oneshot#v0.1.0
```

Needs Node >= 22.12. ESM only; CommonJS projects can still `require()` it (Node's `require(esm)`).

## Set up in a project

Follow [AGENT.md](AGENT.md) (written so an AI agent can do it, but it reads fine for people too). It ends up as:

```
src/scripts/runner/
├── runner.ts            # entry: runCli({ name, plugins, scripts, sequences, audit, logger, describeError })
├── kit.ts               # createScriptKit({ plugins: [...] }) + typed ScriptHandler<...>
├── registry.ts          # kit.defineScript({...}) per script, and sequences
└── plugins/<name>.plugin.ts
```

## Develop

```bash
npm install
npm run typecheck
npm test
npm run build             # dist/
```

Keep `package-lock.json` committed, and regenerate it with npm 11 (`npx npm@11 install`). npm 10.9.0, which ships with
Node 22.12, crashes (`Cannot read properties of null (reading 'edgesOut')`) when it resolves vitest/vite without a
lockfile. That includes the `prepare` build that runs when a project installs oneshot from git.

Release: bump `version` and `CHANGELOG.md`, commit, tag `vX.Y.Z`, push the tag. Projects pin the tag in their
dependency URL.

## License

MIT
