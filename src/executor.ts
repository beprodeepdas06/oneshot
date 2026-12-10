// Runs scripts one at a time in the order given: audit start, start the plugins it needs, hooks, load and run the
// handler, hooks, stop its 'script'-lifecycle plugins, audit finish. Stops at the first failure unless
// continueOnError. Every plugin still running is stopped once the run ends, failure or not.
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { ScriptRunStatus } from './script-runner.type.js';
import type { ExecuteOptions, RunnerConfig, RunnerLogger, ScriptRunResult } from './script-runner.type.js';
import { consoleLogger, defaultDescribeError, prefixedLogger } from './logger.js';
import { createPluginManager, pluginNameOf } from './plugin-manager.js';
import type { ActivePlugin } from './plugin-manager.js';

const actorName = () => {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER ?? 'unknown';
  }
};

type RunContext = {
  config: RunnerConfig;
  options: ExecuteOptions;
  logger: RunnerLogger;
  describeError: (error: unknown) => string;
  manager: ReturnType<typeof createPluginManager>;
  actor: string;
};

const runHooks = async (
  active: ActivePlugin[],
  run: (plugin: ActivePlugin) => Promise<void> | undefined,
  reverse = false,
) => {
  for (const item of reverse ? [...active].reverse() : active) await run(item);
};

const executeSingle = async (run: RunContext, scriptName: string): Promise<ScriptRunResult> => {
  const { config, options, logger, describeError, manager } = run;
  const log = prefixedLogger(logger, scriptName);
  const script = config.scripts.find((item) => item.name === scriptName);
  if (!script) {
    const error = `Script "${scriptName}" is not registered.`;
    log.error(error);
    return { script_name: scriptName, status: ScriptRunStatus.FAILED, duration_ms: 0, error };
  }

  const id = randomUUID();
  const startedAt = new Date();
  await config.audit?.start({
    id,
    script: scriptName,
    ...(script.type ? { type: script.type } : {}),
    dry_run: options.dryRun,
    triggered_by: options.triggeredBy,
    ...(options.sequenceName ? { sequence: options.sequenceName } : {}),
    plugins: script.uses.map(pluginNameOf),
    actor: run.actor,
    started_at: startedAt.toISOString(),
  });

  log.info(`Starting${options.dryRun ? ' · DRY RUN: nothing is written' : ''}`);
  const hookCtx = { scriptName, dryRun: options.dryRun, logger: log };
  const startedNow: string[] = [];
  let active: ActivePlugin[] = [];
  let error: string | undefined;
  try {
    const acquired = await manager.acquire(script.uses, startedNow);
    active = acquired.active;
    await runHooks(active, ({ plugin, client }) => plugin.hooks?.beforeScript?.(client, hookCtx));
    await config.hooks?.beforeScript?.(hookCtx);
    const handler = await script.load();
    await handler({ dryRun: options.dryRun, logger: log, plugins: acquired.clients });
  } catch (caught) {
    error = describeError(caught);
  }

  const durationOf = () => Date.now() - startedAt.getTime();
  let result: ScriptRunResult = {
    script_name: scriptName,
    status: error ? ScriptRunStatus.FAILED : ScriptRunStatus.COMPLETED,
    duration_ms: durationOf(),
    ...(error ? { error } : {}),
  };
  // After-hooks run for a failed script too; one that throws fails a script that had completed
  try {
    await config.hooks?.afterScript?.({ ...hookCtx, result });
    await runHooks(active, ({ plugin, client }) => plugin.hooks?.afterScript?.(client, { ...hookCtx, result }), true);
  } catch (caught) {
    const hookError = `After-script hook failed: ${describeError(caught)}`;
    result = { ...result, status: ScriptRunStatus.FAILED, error: result.error ?? hookError };
    if (error) log.error(hookError);
  }
  await manager.releaseScript(startedNow);

  result = { ...result, duration_ms: durationOf() };
  await config.audit?.finish({
    id,
    status: result.status,
    finished_at: new Date().toISOString(),
    duration_ms: result.duration_ms,
    ...(result.error ? { error: result.error } : {}),
  });
  if (result.error) log.error(`Failed after ${result.duration_ms} ms: ${result.error}`);
  else log.info(`Completed in ${result.duration_ms} ms`);
  return result;
};

/**
 * Runs the scripts in the order given, one at a time. Stops at the first failure unless `continueOnError`.
 * @param config The runner config (plugins, scripts, audit, logger, hooks).
 * @param options Which scripts, dry run, failure handling and who started the run.
 * @returns One result per script attempted (scripts after a stopping failure are left out).
 */
export const executeScripts = async (config: RunnerConfig, options: ExecuteOptions): Promise<ScriptRunResult[]> => {
  const logger = config.logger ?? consoleLogger;
  const describeError = config.describeError ?? defaultDescribeError;
  const log = prefixedLogger(logger, 'runner');
  const manager = createPluginManager({ plugins: config.plugins, dryRun: options.dryRun, logger, describeError });
  const run: RunContext = { config, options, logger, describeError, manager, actor: actorName() };
  const results: ScriptRunResult[] = [];

  log.info(`Running ${options.scriptNames.length} script(s): ${options.scriptNames.join(' → ')}`);
  try {
    await config.hooks?.beforeAll?.({ dryRun: options.dryRun, scriptNames: options.scriptNames, logger: log });
    for (const scriptName of options.scriptNames) {
      const result = await executeSingle(run, scriptName);
      results.push(result);
      if (result.status === ScriptRunStatus.FAILED && !options.continueOnError) {
        log.error(`Stopped at "${scriptName}". Use --continue-on-error to run the rest.`);
        break;
      }
    }
  } finally {
    await manager.releaseAll();
  }
  await config.hooks?.afterAll?.({ dryRun: options.dryRun, results, logger: log });

  const completed = results.filter((result) => result.status === ScriptRunStatus.COMPLETED).length;
  const skipped = options.scriptNames.length - results.length;
  log.info(`Done: ${completed} completed, ${results.length - completed} failed, ${skipped} skipped.`);
  return results;
};

/**
 * Whether every script of a run completed (for the exit code). A stopped run ends on its failed result.
 * @param results What executeScripts returned.
 * @returns True when all of them completed.
 */
export const allCompleted = (results: ScriptRunResult[]) =>
  results.every((result) => result.status === ScriptRunStatus.COMPLETED);
