# AGENT.md: setting up @mindwebs/oneshot in a project

You are an AI agent adding this package to a project, or changing how the project uses it. Follow the steps in order.
Ask the user only where a step says to. When a project already has the wiring (step 3), go to "Adding a script" or
"Adding a plugin" instead.

This file ships inside the package. Read it from `node_modules/@mindwebs/oneshot/AGENT.md`.

## What the package does

- A project registers **plugins** (one per dependency: a database, a cache, an SDK client) and **scripts** (one-off
  seeds, migrations and backfills). Each script lists the plugins it needs in `uses`.
- The runner starts only the plugins the chosen scripts need, dependencies first. It runs the scripts one at a time,
  in order, and stops at the first failure unless `--continue-on-error` is given. It always stops the plugins in
  reverse order, with a timeout.
- `--dry-run` is passed to every handler as `ctx.dryRun`. **The handler must skip its own writes.** The runner cannot
  do that for it.
- An audit store records each run: who ran it, which script, dry run or real, the status and any error. The JSONL file
  store is the default choice.
- `runCli` returns an exit code and never calls `process.exit`. The project's entry file decides how the process ends.

## Step 1: check the project

Run these checks and report anything that fails before you go on.

| Check | How | If it fails |
| --- | --- | --- |
| Node >= 22.12 | `node -v`; check `engines` in `package.json` | Stop. Tell the user the package needs Node 22.12 or later. |
| Module system | `"type"` in `package.json` | `"module"` (ESM): relative imports need a `.js` extension. Absent or `"commonjs"`: it still works, because Node 22.12+ loads ESM through `require` (Node 22 prints a harmless `ExperimentalWarning` about it). In TypeScript, use `"module": "nodenext"` (or `node20`). |
| TypeScript or JS | Look for `tsconfig.json` | JS projects: copy the templates below and drop the types. |
| How TS runs | Look for `tsx` or `ts-node` in `devDependencies` | Without either, add `tsx` as a dev dependency (step 2). |
| Existing scripts | Look for `scripts/`, `seeds/`, `migrations/` and the `package.json` scripts | Keep them where they are. Step 5 registers them. |
| What scripts need | Find how the app connects to its database, cache and clients (e.g. `config/db.*`, `lib/prisma.*`, `redis.*`) | Each of these becomes one plugin in step 4. |
| Logger | Find the app's logger (winston, pino, a `logger.ts`) | Pass it as `logger`; any object with `info(msg)` and `error(msg)` works. Without one, leave it out and the runner uses the console. |

## Step 2: install

```bash
npm i git+ssh://git@github.com/beprodeepdas06/oneshot.git#v0.1.0   # use the tag the user gives, else the latest
npm i -D tsx                                                       # only if the project has no TS runner
```

The repo is public. If the SSH install fails because the machine has no GitHub SSH key (e.g. CI or a server), use the
HTTPS form instead, which needs no login: `npm i github:beprodeepdas06/oneshot#v0.1.0`.

## Step 3: create the wiring

Create the folder below. If the project keeps its scripts somewhere else, use that place instead and change the
paths to match. The import paths below assume `src/scripts/runner/` and a TypeScript ESM project, so relative
imports end in `.js`.

```
src/scripts/runner/
├── runner.ts                 # entry point
├── kit.ts                    # the plugin list + the typed ScriptHandler
├── registry.ts               # every script and sequence
└── plugins/
    └── <name>.plugin.ts      # one per dependency
```

### `kit.ts`

```ts
// The plugins scripts can use. Add a plugin: write plugins/<name>.plugin.ts and add it to the list.
import { createScriptKit } from '@mindwebs/oneshot';
import type { KitPluginName, KitScriptHandler } from '@mindwebs/oneshot';
import { dbPlugin } from './plugins/db.plugin.js';

export const kit = createScriptKit({ plugins: [dbPlugin()] });

export type PluginName = KitPluginName<typeof kit>;

// A handler typed for the plugins it uses, e.g. ScriptHandler<'db'>. Throw to fail the run
export type ScriptHandler<TUses extends PluginName = never> = KitScriptHandler<typeof kit, TUses>;
```

### `registry.ts`

```ts
// Every script the runner can run. Array order = menu order. `load` is a lazy import: nothing loads until it runs.
import type { SequenceRegistry } from '@mindwebs/oneshot';
import { kit } from './kit.js';

export const scripts = [
  kit.defineScript({
    name: 'seed:example',
    description: 'What it does, in one sentence (shown in the menu and in `list`).',
    type: 'seed', // a free label: 'seed', 'migration', 'backfill'...
    uses: ['db'],
    load: async () => (await import('../seeds/seed-example.js')).seedExample,
  }),
];

// Named, ordered lists of script names, e.g. for a release
export const sequences: SequenceRegistry = {};
```

### `runner.ts`

```ts
// oneshot entry: `npm run oneshot` (interactive), or `npm run oneshot -- run|run-sequence|list|history ...`
import { join } from 'node:path';
import { createJsonlAuditStore, runCli } from '@mindwebs/oneshot';
import { kit } from './kit.js';
import { scripts, sequences } from './registry.js';

// One JSON line per start and finish, on the machine that ran the script (add the folder to .gitignore)
const AUDIT_FILE = join(process.env.ONESHOT_RUNS_DIR ?? '.oneshot-runs', 'runs.jsonl');

// Give async loggers time to flush, then force the exit if a handle (pool, socket) is still open
const EXIT_GRACE_MS = 1000;
const exit = (code: number) => {
  process.exitCode = code;
  setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref();
};

runCli({
  name: '<project name> oneshot',
  plugins: kit.plugins,
  scripts,
  sequences,
  audit: createJsonlAuditStore({ file: AUDIT_FILE }),
  // logger,          // the project's logger, if it has one
  // describeError,   // see "Rules": one line, never secrets
})
  .then(exit)
  .catch((error: unknown) => {
    console.error('[runner] Failed:', error instanceof Error ? error.message : error);
    exit(1);
  });
```

### `package.json` and `.gitignore`

Add to `package.json` (use the project's env-file convention; drop `--env-file` if it loads env some other way):

```json
"oneshot": "tsx --env-file=.env src/scripts/runner/runner.ts"
```

If `oneshot` is already taken in `package.json`, pick another name and use it in step 6.

Add `.oneshot-runs/` to `.gitignore`.

## Step 4: write the plugins

Write one plugin per dependency the scripts need, and reuse the project's own connection code. Load everything inside
`setup` (or `describe`) with `await import(...)`, never at the top of the file. Then `list` and the menu stay fast,
and nothing connects until a script that needs it runs.

```ts
// plugins/db.plugin.ts: Mongo via the project's connect function
import { definePlugin } from '@mindwebs/oneshot';
import type { Mongoose } from 'mongoose';

export const dbPlugin = () =>
  definePlugin({
    name: 'db',
    describe: async () => {
      // One line for the plan, e.g. "MongoDB at mongodb://host:27017". Strip credentials
      const url = new URL(process.env.MONGO_URI ?? 'mongodb://unknown');
      return `MongoDB at ${url.protocol}//${url.host}`;
    },
    setup: async (): Promise<Mongoose> => {
      const { connectDB } = await import('../../../config/db.config.js');
      await connectDB();
      const { default: mongoose } = await import('mongoose');
      return mongoose;
    },
    teardown: async (mongoose) => {
      await mongoose.disconnect();
    },
  });
```

Other shapes:

```ts
// Prisma / an SQL pool: same pattern; teardown closes it
setup: async () => { const { PrismaClient } = await import('@prisma/client'); const c = new PrismaClient(); await c.$connect(); return c; },
teardown: async (c) => { await c.$disconnect(); },

// A check after connecting: a throw fails the script, and the plugin is still torn down
check: async (redis) => { await redis.ping(); },

// A plugin built on another: list it in dependsOn, read its client with ctx.use
dependsOn: ['db'],
setup: async (ctx) => { const db = ctx.use<Mongoose>('db'); return createRepo(db); },

// Dry runs: 'real' (default: start it, the handler skips writes), 'skip' (handler gets undefined), or a stub factory
dryRun: 'skip',
dryRun: () => fakeMailer(),

// Around each script instead of once per run (a script can also override: uses: [{ plugin: 'db', lifecycle: 'script' }])
lifecycle: 'script',
```

All fields: `name`, `dependsOn`, `lifecycle` (`'run'` | `'script'`), `setup`, `teardown`, `check`, `dryRun`,
`describe`, `teardownTimeoutMs` (default 5000), `hooks.beforeScript` / `hooks.afterScript`.

## Step 5: write or move the scripts

A script is a handler module plus one `kit.defineScript` entry in `registry.ts`.

```ts
// src/scripts/seeds/seed-example.ts
import type { ScriptHandler } from '../runner/kit.js';

export const seedExample: ScriptHandler<'db'> = async ({ dryRun, logger, plugins }) => {
  const db = plugins.db; // typed from the plugin's setup return
  const missing = await findMissing(db);
  logger.info(`Found ${missing.length} to create`);
  if (dryRun) return; // read and report, write nothing
  await create(db, missing);
  logger.info('Created');
};
```

If the project already has one-off scripts that run as `tsx some-script.ts`:
1. Move each one's body into an exported handler. Replace its own connect and disconnect with a plugin in `uses`.
   Replace `process.exit(1)` with `throw`.
2. Add `if (dryRun)` guards around every write.
3. Register it in `registry.ts`. Ask the user before you delete the old `package.json` script entries.

## Step 6: verify

Run these. Don't run anything with real writes unless the user asks you to.

```bash
npm run oneshot -- list                         # lists every script; connects nothing; exit 0
npm run oneshot -- run <a-script> --dry-run     # starts its plugins, runs, stops them; exit 0
npm run oneshot -- history                      # shows the dry run above
```

If the config has a problem (duplicate names, unknown plugins in `uses` or `dependsOn`, cycles, empty descriptions,
sequences naming unknown scripts), every command prints all of the problems and exits 1. Fix them all, then run again.

If the process doesn't exit after a run, some module opened a handle the plugins didn't close. Either add a teardown
for it or rely on the forced exit in `runner.ts`.

Tell the user which files you created and which commands you ran, with their results.

## Rules

- **Handlers honour `ctx.dryRun`**: read, then log what would change, then return before writing.
- **Scripts can run twice safely**: check before creating, use upserts, skip what has already been done.
- **Lazy loading**: scripts load through `load: async () => (await import(...)).handler`, and plugins import their
  dependencies inside `setup`. Never import the app's DB or config at the top of `registry.ts`, `kit.ts` or a plugin.
- **No secrets in output**: `describe` prints a host, never a URI with a password. `describeError` returns one line,
  such as `error.message` or a status code, never request bodies or headers. It also goes into the audit file.
- **Throw to fail**: a handler that throws marks the script failed. The run stops there unless
  `--continue-on-error` is given.
- **Don't edit the package** in `node_modules`. If the runner itself needs a change, tell the user. It is made in the
  `beprodeepdas06/oneshot` repo and released as a new tag.

## API reference

| Export | Use |
| --- | --- |
| `definePlugin(plugin)` | Defines one plugin and keeps its name and client type. |
| `createScriptKit({ plugins })` | Returns `{ plugins, defineScript }`. `defineScript` checks `uses` against the plugin names and types the handler. |
| `KitScriptHandler<typeof kit, 'a' \| 'b'>`, `KitPluginName<typeof kit>` | Handler and plugin-name types (alias them in `kit.ts`). |
| `runCli(config, argv?)` | The CLI. Validates `config`, then runs the command. Resolves to the exit code. |
| `executeScripts(config, options)`, `allCompleted(results)` | Run scripts without the CLI (from other code or tests). |
| `validateRunnerConfig(config)` | Every problem with a config, as a list of strings. |
| `createJsonlAuditStore({ file })`, `noopAuditStore` | Audit stores. Write your own by implementing `AuditStore` (`start`, `finish`, `list`), e.g. one backed by a DB collection. |
| `PluginLifecycle`, `ScriptRunStatus`, `AuditStatus` | Constants. |

`RunnerConfig`: `name`, `plugins`, `scripts`, `sequences?`, `audit?`, `logger?`, `describeError?`, and `hooks?`
(`beforeAll`, `afterAll`, `beforeScript`, `afterScript`).
