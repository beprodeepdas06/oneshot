// Script runner public types: a project gives the runner plugins, scripts, an audit store and a logger.

export type RunnerLogger = {
  info: (message: string) => void;
  error: (message: string) => void;
};

// When a plugin starts and stops
export const PluginLifecycle = {
  // Starts before the first script that needs it, stops when the whole run ends (the default)
  RUN: 'run',
  // Starts before each script that needs it, stops right after that script
  SCRIPT: 'script',
} as const;
export type PluginLifecycle = (typeof PluginLifecycle)[keyof typeof PluginLifecycle];

// What a plugin does in a dry run: start for real, not start at all, or a stub client built instead of setup
export type PluginDryRun<TClient> = 'real' | 'skip' | ((ctx: PluginContext) => TClient | Promise<TClient>);

// Passed to a plugin's setup, check and teardown
export type PluginContext = {
  dryRun: boolean;
  // Prefixed with the plugin's name
  logger: RunnerLogger;
  // The client of a plugin named in dependsOn (already started). Throws for any other name
  use: <T>(pluginName: string) => T;
};

export type PluginScriptHookContext = {
  scriptName: string;
  dryRun: boolean;
  logger: RunnerLogger;
};

// Methods (not function properties) on purpose: a plugin with a concrete client type stays assignable to AnyPlugin
export type ScriptPlugin<TName extends string = string, TClient = unknown, TDryRun = PluginDryRun<TClient>> = {
  // Unique; what scripts put in `uses`
  name: TName;
  // Plugins started first; their clients reach setup through ctx.use
  dependsOn?: readonly string[];
  // Default 'run'; a script can override it in `uses`
  lifecycle?: PluginLifecycle;
  // Connects or creates the dependency; returns the client handlers get (or nothing)
  setup(ctx: PluginContext): Promise<TClient>;
  // Disconnects or flushes. Always called for a started plugin, even after a failure
  teardown?(client: TClient, ctx: PluginContext): Promise<void>;
  // Runs after setup (not for a dry-run stub); a throw fails the script
  check?(client: TClient, ctx: PluginContext): Promise<void>;
  // Default 'real'
  dryRun?: TDryRun;
  // One line for the plan and the start log, e.g. "MongoDB at mongodb://host:27017". Never credentials
  describe?(): string | Promise<string>;
  // Default 5000
  teardownTimeoutMs?: number;
  hooks?: {
    beforeScript?(client: TClient, ctx: PluginScriptHookContext): Promise<void>;
    afterScript?(client: TClient, ctx: PluginScriptHookContext & { result: ScriptRunResult }): Promise<void>;
  };
};

export type AnyPlugin = ScriptPlugin<string, unknown, unknown>;

// A plugin name, or a name with a lifecycle for this script only
export type PluginUse<TName extends string = string> = TName | { plugin: TName; lifecycle: PluginLifecycle };

export type ScriptContext<TPlugins = Record<string, unknown>> = {
  // Write nothing; log what would change
  dryRun: boolean;
  // Prefixed with the script's name
  logger: RunnerLogger;
  // The clients of the plugins the script declared in `uses`
  plugins: TPlugins;
};

// Throw to fail the run
export type ScriptHandler<TPlugins = Record<string, unknown>> = (ctx: ScriptContext<TPlugins>) => Promise<void>;

// Bivariant on purpose, so a handler typed for its own plugins fits the runtime definition below
type AnyScriptHandler = {
  bivarianceHack(ctx: ScriptContext<Record<string, unknown>>): Promise<void>;
}['bivarianceHack'];

export type ScriptDefinition = {
  // Registry key, also what `run <name>` takes, e.g. "migrate:verdicts"
  name: string;
  description: string;
  // A free label shown in lists and the audit, e.g. "migration"
  type?: string;
  uses: readonly PluginUse[];
  // A lazy import, so the script's modules (and anything they open on import) load only when it runs
  load: () => Promise<AnyScriptHandler>;
};

// Named, ordered lists of script names, e.g. for a release
export type SequenceRegistry = Record<string, readonly string[]>;

export const ScriptRunStatus = {
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;
export type ScriptRunStatus = (typeof ScriptRunStatus)[keyof typeof ScriptRunStatus];

// What the runner reports per attempted script
export type ScriptRunResult = {
  script_name: string;
  status: ScriptRunStatus;
  duration_ms: number;
  error?: string;
};

// Audit: 'running' only while a start has no finish; the history shows that as 'interrupted' once read back
export const AuditStatus = {
  ...ScriptRunStatus,
  INTERRUPTED: 'interrupted',
} as const;
export type AuditStatus = (typeof AuditStatus)[keyof typeof AuditStatus];

export type AuditStartRecord = {
  id: string;
  script: string;
  type?: string;
  dry_run: boolean;
  // 'cli', 'interactive' or 'sequence:<name>'
  triggered_by: string;
  sequence?: string;
  plugins: string[];
  // Who ran it (OS user)
  actor: string;
  // ISO date
  started_at: string;
};

export type AuditFinishRecord = {
  id: string;
  status: ScriptRunStatus;
  finished_at: string;
  duration_ms: number;
  // describeError output: never secrets
  error?: string;
};

export type AuditRecord = AuditStartRecord & {
  status: AuditStatus;
  finished_at?: string;
  duration_ms?: number;
  error?: string;
};

export type AuditStore = {
  start(record: AuditStartRecord): Promise<void>;
  finish(record: AuditFinishRecord): Promise<void>;
  // Newest first
  list(filter: { script?: string; limit: number }): Promise<AuditRecord[]>;
};

export type RunnerHooks = {
  beforeAll?(ctx: { dryRun: boolean; scriptNames: string[]; logger: RunnerLogger }): Promise<void>;
  afterAll?(ctx: { dryRun: boolean; results: ScriptRunResult[]; logger: RunnerLogger }): Promise<void>;
  beforeScript?(ctx: PluginScriptHookContext): Promise<void>;
  afterScript?(ctx: PluginScriptHookContext & { result: ScriptRunResult }): Promise<void>;
};

export type RunnerConfig = {
  // Shown in --help and the interactive intro
  name: string;
  plugins: readonly AnyPlugin[];
  // Array order = menu order
  scripts: readonly ScriptDefinition[];
  sequences?: SequenceRegistry;
  // Default: records nothing
  audit?: AuditStore;
  // Default: console
  logger?: RunnerLogger;
  // Turns a caught error into one line for logs and the audit. Default: the error's message
  describeError?: (error: unknown) => string;
  hooks?: RunnerHooks;
};

export type ExecuteOptions = {
  scriptNames: string[];
  dryRun: boolean;
  continueOnError: boolean;
  triggeredBy: string;
  sequenceName?: string;
};
