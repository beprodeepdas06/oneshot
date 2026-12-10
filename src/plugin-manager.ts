// Starts and stops plugins for a run: only the ones the scripts use (and their dependencies), dependencies first,
// each at its lifecycle's points, and always stopped in reverse start order (with a timeout) even after a failure.
import { PluginLifecycle } from './script-runner.type.js';
import type { AnyPlugin, PluginContext, PluginUse, RunnerLogger } from './script-runner.type.js';
import { prefixedLogger } from './logger.js';

const DEFAULT_TEARDOWN_TIMEOUT_MS = 5000;

type ResolvedPlugin = { name: string; lifecycle: PluginLifecycle };

type StartedPlugin = {
  plugin: AnyPlugin;
  client: unknown;
  lifecycle: PluginLifecycle;
  ctx: PluginContext;
  // Started as a dry-run stub (no teardown) or skipped in a dry run (no client)
  stub: boolean;
  skipped: boolean;
};

// The plugins a script's hooks run for: started ones (stubs included), in start order
export type ActivePlugin = { plugin: AnyPlugin; client: unknown };

/**
 * The plugin name of a `uses` entry.
 * @param use A name, or a name with a lifecycle.
 * @returns The name.
 */
export const pluginNameOf = (use: PluginUse) => (typeof use === 'string' ? use : use.plugin);

/**
 * What a script needs, in start order: its plugins and their dependencies (dependencies first). A plugin's lifecycle
 * is the script's override, else its own, else 'run'; a dependency of a 'run' plugin runs for the whole run too.
 * @param plugins Every registered plugin.
 * @param uses The script's `uses`.
 * @returns The plugins to start, dependencies first.
 */
export const resolvePlugins = (plugins: readonly AnyPlugin[], uses: readonly PluginUse[]): ResolvedPlugin[] => {
  const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]));
  const lifecycles = new Map<string, PluginLifecycle>();
  const order: string[] = [];
  const visiting = new Set<string>();

  const visit = (name: string) => {
    if (lifecycles.has(name)) return;
    const plugin = byName.get(name);
    if (!plugin) throw new Error(`Plugin "${name}" is not registered.`);
    if (visiting.has(name)) throw new Error(`Plugin "${name}" depends on itself.`);
    visiting.add(name);
    for (const dependency of plugin.dependsOn ?? []) visit(dependency);
    visiting.delete(name);
    lifecycles.set(name, plugin.lifecycle ?? PluginLifecycle.RUN);
    order.push(name);
  };

  for (const use of uses) {
    visit(pluginNameOf(use));
    if (typeof use !== 'string') lifecycles.set(use.plugin, use.lifecycle);
  }
  // Dependents come after their dependencies, so walking backwards reaches a dependent before its dependencies
  for (const name of [...order].reverse()) {
    if (lifecycles.get(name) !== PluginLifecycle.RUN) continue;
    for (const dependency of byName.get(name)?.dependsOn ?? []) lifecycles.set(dependency, PluginLifecycle.RUN);
  }
  return order.map((name) => ({ name, lifecycle: lifecycles.get(name) ?? PluginLifecycle.RUN }));
};

const withTimeout = <T>(promise: Promise<T>, ms: number, label: string) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });

type PluginManagerOptions = {
  plugins: readonly AnyPlugin[];
  dryRun: boolean;
  logger: RunnerLogger;
  describeError: (error: unknown) => string;
};

/**
 * Creates the plugin manager for one run.
 * @param options The registered plugins, dry run, logger and error description.
 * @returns acquire (per script), releaseScript (after each script) and releaseAll (after the run).
 */
export const createPluginManager = ({ plugins, dryRun, logger, describeError }: PluginManagerOptions) => {
  const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]));
  const started = new Map<string, StartedPlugin>();
  const startOrder: string[] = [];

  const contextFor = (plugin: AnyPlugin): PluginContext => ({
    dryRun,
    logger: prefixedLogger(logger, plugin.name),
    use: <T>(name: string) => {
      if (!plugin.dependsOn?.includes(name)) {
        throw new Error(`Plugin "${plugin.name}" used "${name}" without listing it in dependsOn.`);
      }
      return started.get(name)?.client as T;
    },
  });

  const record = (name: string, entry: StartedPlugin, startedNow: string[]) => {
    started.set(name, entry);
    startOrder.push(name);
    startedNow.push(name);
  };

  const describe = async (plugin: AnyPlugin) => {
    try {
      return plugin.describe ? await plugin.describe() : undefined;
    } catch {
      return undefined;
    }
  };

  const start = async ({ name, lifecycle }: ResolvedPlugin, startedNow: string[]) => {
    const plugin = byName.get(name);
    if (!plugin) throw new Error(`Plugin "${name}" is not registered.`);
    const ctx = contextFor(plugin);
    const mode = plugin.dryRun ?? 'real';

    if (dryRun && mode === 'skip') {
      ctx.logger.info('Not started: skipped in a dry run');
      record(name, { plugin, client: undefined, lifecycle, ctx, stub: false, skipped: true }, startedNow);
      return;
    }
    if (dryRun && typeof mode === 'function') {
      const stub = (mode as (ctx: PluginContext) => unknown)(ctx);
      record(name, { plugin, client: await stub, lifecycle, ctx, stub: true, skipped: false }, startedNow);
      ctx.logger.info('Started a dry-run stub');
      return;
    }

    const description = await describe(plugin);
    ctx.logger.info(`Starting${description ? `: ${description}` : ''}`);
    const client = await plugin.setup(ctx);
    // Recorded before the check, so a failed check still tears the plugin down
    record(name, { plugin, client, lifecycle, ctx, stub: false, skipped: false }, startedNow);
    if (plugin.check) await plugin.check(client, ctx);
  };

  const stop = async (name: string) => {
    const entry = started.get(name);
    if (!entry) return;
    started.delete(name);
    startOrder.splice(startOrder.indexOf(name), 1);
    if (entry.skipped || entry.stub || !entry.plugin.teardown) return;
    const timeoutMs = entry.plugin.teardownTimeoutMs ?? DEFAULT_TEARDOWN_TIMEOUT_MS;
    try {
      await withTimeout(entry.plugin.teardown(entry.client, entry.ctx), timeoutMs, 'Teardown');
      entry.ctx.logger.info('Stopped');
    } catch (error) {
      entry.ctx.logger.error(`Teardown failed: ${describeError(error)}`);
    }
  };

  /**
   * Starts what a script needs that isn't running yet.
   * @param uses The script's `uses`.
   * @param startedNow Filled with the plugins started for this script, also when a start fails part way.
   * @returns The clients by plugin name, and the started plugins for the script's hooks.
   */
  const acquire = async (uses: readonly PluginUse[], startedNow: string[]) => {
    const needed = resolvePlugins(plugins, uses);
    for (const item of needed) {
      if (!started.has(item.name)) await start(item, startedNow);
    }
    const clients: Record<string, unknown> = {};
    const active: ActivePlugin[] = [];
    for (const { name } of needed) {
      const entry = started.get(name);
      clients[name] = entry?.client;
      if (entry && !entry.skipped) active.push({ plugin: entry.plugin, client: entry.client });
    }
    return { clients, active };
  };

  /**
   * Stops the 'script'-lifecycle plugins started for a script, newest first.
   * @param startedNow What acquire started for the script.
   * @returns Resolves once they are stopped.
   */
  const releaseScript = async (startedNow: string[]) => {
    for (const name of [...startedNow].reverse()) {
      if (started.get(name)?.lifecycle === PluginLifecycle.SCRIPT) await stop(name);
    }
  };

  /**
   * Stops every plugin still running, newest first.
   * @returns Resolves once they are stopped.
   */
  const releaseAll = async () => {
    for (const name of [...startOrder].reverse()) await stop(name);
  };

  return { acquire, releaseScript, releaseAll };
};
