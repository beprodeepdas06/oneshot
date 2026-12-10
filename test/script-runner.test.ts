import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditStatus,
  ScriptRunStatus,
  allCompleted,
  createJsonlAuditStore,
  createScriptKit,
  definePlugin,
  executeScripts,
  runCli,
  validateRunnerConfig,
} from '../src/index.js';
import type { AnyPlugin, RunnerConfig, ScriptDefinition } from '../src/index.js';

// Script runner: order, stop on failure, plugin lifecycles, dependencies, dry-run modes,
// lazy loading, validation and the JSONL audit. No database: plugins are fakes that record what happened

const events: string[] = [];
const silent = { info: () => {}, error: () => {} };

const fakePlugin = (name: string, extra: Partial<AnyPlugin> = {}): AnyPlugin => ({
  name,
  setup: async () => {
    events.push(`setup:${name}`);
    return { name };
  },
  teardown: async () => {
    events.push(`teardown:${name}`);
  },
  ...extra,
});

const script = (name: string, uses: ScriptDefinition['uses'] = [], fail = false): ScriptDefinition => ({
  name,
  description: name,
  type: 'backfill',
  uses,
  load: async () => {
    events.push(`load:${name}`);
    return async ({ dryRun, plugins }) => {
      events.push(`run:${name}:${dryRun ? 'dry' : 'real'}:${Object.keys(plugins).join('+')}`);
      if (fail) throw new Error(`${name} broke`);
    };
  },
});

const options = { dryRun: false, continueOnError: false, triggeredBy: 'cli' };

let dir: string;
const configWith = (partial: Partial<RunnerConfig>): RunnerConfig => ({
  name: 'test runner',
  plugins: [],
  scripts: [],
  logger: silent,
  ...partial,
});

beforeEach(async () => {
  events.length = 0;
  dir = await mkdtemp(join(tmpdir(), 'script-runner-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('executeScripts', () => {
  it('runs the scripts in the order given and loads only those', async () => {
    const config = configWith({ scripts: [script('first'), script('second'), script('unpicked')] });
    const results = await executeScripts(config, { ...options, scriptNames: ['second', 'first'], dryRun: true });

    expect(events).toEqual(['load:second', 'run:second:dry:', 'load:first', 'run:first:dry:']);
    expect(results.map((result) => [result.script_name, result.status])).toEqual([
      ['second', ScriptRunStatus.COMPLETED],
      ['first', ScriptRunStatus.COMPLETED],
    ]);
    expect(allCompleted(results)).toBe(true);
  });

  it('stops at the first failure unless continueOnError', async () => {
    const config = configWith({ scripts: [script('first'), script('broken', [], true), script('last')] });
    const stopped = await executeScripts(config, { ...options, scriptNames: ['first', 'broken', 'last'] });
    expect(stopped.map((result) => result.script_name)).toEqual(['first', 'broken']);
    expect(stopped[1]?.error).toBe('broken broke');
    expect(allCompleted(stopped)).toBe(false);

    const all = await executeScripts(config, {
      ...options,
      scriptNames: ['first', 'broken', 'last'],
      continueOnError: true,
    });
    expect(all.map((result) => result.status)).toEqual([
      ScriptRunStatus.COMPLETED,
      ScriptRunStatus.FAILED,
      ScriptRunStatus.COMPLETED,
    ]);
  });

  it('fails an unknown script without running it', async () => {
    const results = await executeScripts(configWith({}), { ...options, scriptNames: ['nope'] });
    expect(results).toEqual([
      {
        script_name: 'nope',
        status: ScriptRunStatus.FAILED,
        duration_ms: 0,
        error: 'Script "nope" is not registered.',
      },
    ]);
  });
});

describe('plugins', () => {
  it("starts a 'run' plugin once, before the first script that needs it, and stops it after the run", async () => {
    const config = configWith({
      plugins: [fakePlugin('db'), fakePlugin('unused')],
      scripts: [script('a', ['db']), script('b', ['db']), script('none')],
    });
    await executeScripts(config, { ...options, scriptNames: ['none', 'a', 'b'] });

    expect(events).toEqual([
      'load:none',
      'run:none:real:',
      'setup:db',
      'load:a',
      'run:a:real:db',
      'load:b',
      'run:b:real:db',
      'teardown:db',
    ]);
  });

  it("starts a 'script' plugin around each script, and a script can override the lifecycle", async () => {
    const config = configWith({
      plugins: [fakePlugin('mail', { lifecycle: 'script' }), fakePlugin('db')],
      scripts: [script('a', ['mail']), script('b', ['mail', { plugin: 'db', lifecycle: 'script' }])],
    });
    await executeScripts(config, { ...options, scriptNames: ['a', 'b'] });

    expect(events).toEqual([
      'setup:mail',
      'load:a',
      'run:a:real:mail',
      'teardown:mail',
      'setup:mail',
      'setup:db',
      'load:b',
      'run:b:real:mail+db',
      'teardown:db',
      'teardown:mail',
    ]);
  });

  it('starts dependencies first, hands their clients to setup, and stops in reverse order', async () => {
    let seen: unknown;
    const config = configWith({
      plugins: [
        fakePlugin('email', {
          dependsOn: ['files'],
          setup: async (ctx) => {
            seen = ctx.use('files');
            events.push('setup:email');
            return {};
          },
        }),
        fakePlugin('files', { dependsOn: ['db'] }),
        fakePlugin('db'),
      ],
      scripts: [script('a', ['email'])],
    });
    await executeScripts(config, { ...options, scriptNames: ['a'] });

    expect(seen).toEqual({ name: 'files' });
    expect(events).toEqual([
      'setup:db',
      'setup:files',
      'setup:email',
      'load:a',
      'run:a:real:db+files+email',
      'teardown:email',
      'teardown:files',
      'teardown:db',
    ]);
  });

  it('stops started plugins after a failed script, a failed setup and a failed check', async () => {
    const config = configWith({
      plugins: [
        fakePlugin('db'),
        fakePlugin('down', {
          setup: async () => {
            throw new Error('cannot connect');
          },
        }),
        fakePlugin('sick', {
          check: async () => {
            throw new Error('ping failed');
          },
        }),
      ],
      scripts: [script('broken', ['db'], true), script('needs-down', ['db', 'down']), script('needs-sick', ['sick'])],
    });

    const results = await executeScripts(config, {
      ...options,
      scriptNames: ['broken', 'needs-down', 'needs-sick'],
      continueOnError: true,
    });

    expect(results.map((result) => result.error)).toEqual(['broken broke', 'cannot connect', 'ping failed']);
    expect(events).not.toContain('load:needs-down');
    expect(events).not.toContain('load:needs-sick');
    expect(events.slice(-2)).toEqual(['teardown:sick', 'teardown:db']);
  });

  it('gives up on a teardown that hangs, and the run still ends', async () => {
    const config = configWith({
      plugins: [fakePlugin('stuck', { teardown: () => new Promise<void>(() => {}), teardownTimeoutMs: 50 })],
      scripts: [script('a', ['stuck'])],
    });
    const results = await executeScripts(config, { ...options, scriptNames: ['a'] });
    expect(allCompleted(results)).toBe(true);
  });

  it("dry runs: 'real' starts, 'skip' doesn't, a stub replaces setup and has no teardown", async () => {
    const config = configWith({
      plugins: [
        fakePlugin('db'),
        fakePlugin('sms', { dryRun: 'skip' }),
        fakePlugin('mail', { dryRun: () => ({ stub: true }) }),
      ],
      scripts: [
        {
          ...script('a'),
          uses: ['db', 'sms', 'mail'],
          load:
            async () =>
            async ({ plugins }) => {
              events.push(`clients:${JSON.stringify(plugins)}`);
            },
        },
      ],
    });
    await executeScripts(config, { ...options, scriptNames: ['a'], dryRun: true });

    expect(events).toEqual(['setup:db', 'clients:{"db":{"name":"db"},"mail":{"stub":true}}', 'teardown:db']);
  });

  it('runs plugin and runner hooks around each script', async () => {
    const config = configWith({
      plugins: [
        fakePlugin('db', {
          hooks: {
            beforeScript: async (_client, ctx) => void events.push(`db:before:${ctx.scriptName}`),
            afterScript: async (_client, ctx) => void events.push(`db:after:${ctx.result.status}`),
          },
        }),
      ],
      scripts: [script('a', ['db'])],
      hooks: {
        beforeAll: async () => void events.push('beforeAll'),
        beforeScript: async () => void events.push('beforeScript'),
        afterScript: async () => void events.push('afterScript'),
        afterAll: async ({ results }) => void events.push(`afterAll:${results.length}`),
      },
    });
    await executeScripts(config, { ...options, scriptNames: ['a'] });

    expect(events).toEqual([
      'beforeAll',
      'setup:db',
      'db:before:a',
      'beforeScript',
      'load:a',
      'run:a:real:db',
      'afterScript',
      'db:after:completed',
      'teardown:db',
      'afterAll:1',
    ]);
  });
});

describe('validateRunnerConfig', () => {
  it('lists every problem', () => {
    const problems = validateRunnerConfig(
      configWith({
        plugins: [
          fakePlugin('db'),
          fakePlugin('db'),
          fakePlugin('a', { dependsOn: ['b'] }),
          fakePlugin('b', { dependsOn: ['a'] }),
          fakePlugin('c', { dependsOn: ['ghost'] }),
        ],
        scripts: [script('x', ['db', 'db', 'nope']), script('x'), { ...script('y'), description: ' ' }],
        sequences: { empty: [], bad: ['x', 'missing'] },
      }),
    );

    expect(problems).toEqual([
      'Plugin name "db" is used more than once.',
      'Plugin "c" depends on unknown plugin "ghost".',
      'Plugin dependency cycle: a → b → a.',
      'Script name "x" is used more than once.',
      'Script "x" uses unknown plugin "nope".',
      'Script "x" lists plugin "db" more than once.',
      'Script "y" has no description.',
      'Sequence "empty" is empty.',
      'Sequence "bad" names unknown script "missing".',
    ]);
  });

  it('runCli refuses an invalid config before running anything', async () => {
    const code = await runCli(configWith({ scripts: [script('x'), script('x')] }), ['node', 'runner', 'run', 'x']);
    expect(code).toBe(1);
    expect(events).toEqual([]);
  });
});

describe('createScriptKit', () => {
  it('returns the plugins and the scripts as given', () => {
    const plugin = definePlugin({ name: 'db', setup: async () => 1 });
    const testKit = createScriptKit({ plugins: [plugin] });
    const definition = testKit.defineScript({
      name: 'a',
      description: 'a',
      uses: ['db'],
      load: async () => async () => {},
    });
    expect(testKit.plugins).toEqual([plugin]);
    expect(definition.uses).toEqual(['db']);
  });
});

describe('JSONL audit', () => {
  it('records a start and a finish line per run and reads them back newest first', async () => {
    const file = join(dir, 'nested', 'runs.jsonl');
    const audit = createJsonlAuditStore({ file });
    const config = configWith({
      plugins: [fakePlugin('db')],
      scripts: [script('ok', ['db']), script('broken', [], true)],
      audit,
      describeError: () => 'described',
    });
    await executeScripts(config, { ...options, scriptNames: ['ok', 'broken'], dryRun: true, sequenceName: 'rel' });

    const lines = (await readFile(file, 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(4);
    const records = await audit.list({ limit: 10 });
    expect(records.map((record) => [record.script, record.status])).toEqual(
      expect.arrayContaining([
        ['ok', AuditStatus.COMPLETED],
        ['broken', AuditStatus.FAILED],
      ]),
    );
    const ok = records.find((record) => record.script === 'ok');
    expect(ok).toMatchObject({
      type: 'backfill',
      dry_run: true,
      triggered_by: 'cli',
      sequence: 'rel',
      plugins: ['db'],
    });
    expect(typeof ok?.duration_ms).toBe('number');
    expect(records.find((record) => record.script === 'broken')?.error).toBe('described');
    expect(await audit.list({ script: 'ok', limit: 10 })).toHaveLength(1);
  });

  it('reads a start with no finish as interrupted, skips broken lines and returns nothing for a missing file', async () => {
    const file = join(dir, 'runs.jsonl');
    const audit = createJsonlAuditStore({ file });
    expect(await audit.list({ limit: 5 })).toEqual([]);

    await audit.start({
      id: 'r1',
      script: 'crashed',
      dry_run: false,
      triggered_by: 'cli',
      plugins: [],
      actor: 'tester',
      started_at: new Date().toISOString(),
    });
    await writeFile(file, `${await readFile(file, 'utf8')}not json\n`);

    expect(await audit.list({ limit: 5 })).toMatchObject([{ id: 'r1', status: AuditStatus.INTERRUPTED }]);
  });
});
