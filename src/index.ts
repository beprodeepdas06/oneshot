// @mindwebs/script-runner public API: everything a project needs comes from here.
export { definePlugin, createScriptKit } from './plugin.js';
export type { KitPluginName, KitScriptHandler, PluginClients, ScriptKit } from './plugin.js';
export { runCli } from './cli/cli.js';
export { executeScripts, allCompleted } from './executor.js';
export { validateRunnerConfig } from './validate.js';
export { createJsonlAuditStore } from './audit/jsonl.store.js';
export { noopAuditStore } from './audit/noop.store.js';
export { PluginLifecycle, ScriptRunStatus, AuditStatus } from './script-runner.type.js';
export type {
  AnyPlugin,
  AuditRecord,
  AuditStore,
  PluginContext,
  PluginDryRun,
  PluginUse,
  RunnerConfig,
  RunnerHooks,
  RunnerLogger,
  ScriptContext,
  ScriptDefinition,
  ScriptHandler,
  ScriptPlugin,
  ScriptRunResult,
  SequenceRegistry,
} from './script-runner.type.js';
