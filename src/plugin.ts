// Plugin and script definitions with types: definePlugin for one dependency, createScriptKit to type a project's
// scripts and handlers from its plugin list.
import type {
  AnyPlugin,
  PluginDryRun,
  PluginUse,
  ScriptDefinition,
  ScriptHandler,
  ScriptPlugin,
} from './script-runner.type.js';

/**
 * Defines a plugin: how to start, stop and stand in for one dependency (a database, an SDK client, a check).
 * Load anything the plugin needs (env, SDKs, project services) inside `setup` with `await import(...)`, so nothing
 * loads until a script that uses it runs.
 * @param plugin The plugin's name, setup and optional teardown, check, dry-run mode, lifecycle and hooks.
 * @returns The same plugin, with its name and client type kept for createScriptKit.
 */
export const definePlugin = <
  const TName extends string,
  TClient = void,
  const TDryRun extends PluginDryRun<TClient> = 'real',
>(
  plugin: ScriptPlugin<TName, TClient, TDryRun>,
) => plugin;

type PluginByName<TPlugins extends readonly AnyPlugin[], TName> = Extract<TPlugins[number], { name: TName }>;

// A plugin that skips dry runs gives handlers `undefined` then
type ClientOf<TPlugin> =
  TPlugin extends ScriptPlugin<string, infer TClient, infer TDryRun>
    ? 'skip' extends TDryRun
      ? TClient | undefined
      : TClient
    : never;

// The clients a handler gets for the plugins it uses
export type PluginClients<TPlugins extends readonly AnyPlugin[], TUses extends string> = {
  [TName in TUses]: ClientOf<PluginByName<TPlugins, TName>>;
};

export type ScriptKit<TPlugins extends readonly AnyPlugin[]> = {
  plugins: TPlugins;
  // `uses` accepts only registered plugin names; the handler `load` returns may use only those plugins
  defineScript: <const TUses extends TPlugins[number]['name'] = never>(script: {
    name: string;
    description: string;
    type?: string;
    uses: readonly PluginUse<TUses>[];
    load: () => Promise<ScriptHandler<NoInfer<PluginClients<TPlugins, TUses>>>>;
  }) => ScriptDefinition;
};

export type KitPluginName<TKit> = TKit extends ScriptKit<infer TPlugins> ? TPlugins[number]['name'] : never;

// A handler typed for the plugins it uses, e.g. KitScriptHandler<typeof kit, 'mongo'>
export type KitScriptHandler<TKit, TUses extends KitPluginName<TKit>> =
  TKit extends ScriptKit<infer TPlugins> ? ScriptHandler<PluginClients<TPlugins, TUses>> : never;

/**
 * Builds a project's script kit from its plugins: `kit.defineScript` checks `uses` against the plugin names and the
 * handler against the plugins it declared.
 * @param config The project's plugins.
 * @returns The kit (its plugins go to runCli).
 */
export const createScriptKit = <const TPlugins extends readonly AnyPlugin[]>(config: {
  plugins: TPlugins;
}): ScriptKit<TPlugins> => ({
  plugins: config.plugins,
  defineScript: (script) => script,
});
