// Checks a runner config before any command or prompt and collects every problem, not just the first.
import type { RunnerConfig } from './script-runner.type.js';
import { pluginNameOf } from './plugin-manager.js';

const duplicatesOf = (names: string[]) => [...new Set(names.filter((name, i) => names.indexOf(name) !== i))];

/**
 * Every problem in a runner config: duplicate or empty names, unknown plugins in `uses` or `dependsOn`, dependency
 * cycles, empty descriptions, and sequences that are empty or name an unknown script.
 * @param config The runner config.
 * @returns One line per problem (empty when the config is fine).
 */
export const validateRunnerConfig = (config: RunnerConfig): string[] => {
  const problems: string[] = [];
  const pluginNames = config.plugins.map((plugin) => plugin.name);
  const known = new Set(pluginNames);

  for (const name of duplicatesOf(pluginNames)) problems.push(`Plugin name "${name}" is used more than once.`);
  for (const plugin of config.plugins) {
    if (!plugin.name.trim()) problems.push('A plugin has an empty name.');
    for (const dependency of plugin.dependsOn ?? []) {
      if (!known.has(dependency)) problems.push(`Plugin "${plugin.name}" depends on unknown plugin "${dependency}".`);
    }
  }

  // Dependency cycles (each reported once, from where it was found)
  const byName = new Map(config.plugins.map((plugin) => [plugin.name, plugin]));
  const done = new Set<string>();
  const visit = (name: string, path: string[]) => {
    if (path.includes(name)) {
      problems.push(`Plugin dependency cycle: ${[...path.slice(path.indexOf(name)), name].join(' → ')}.`);
      return;
    }
    if (done.has(name)) return;
    for (const dependency of byName.get(name)?.dependsOn ?? []) visit(dependency, [...path, name]);
    done.add(name);
  };
  for (const name of known) visit(name, []);

  const scriptNames = config.scripts.map((script) => script.name);
  for (const name of duplicatesOf(scriptNames)) problems.push(`Script name "${name}" is used more than once.`);
  for (const script of config.scripts) {
    const label = script.name.trim() ? `Script "${script.name}"` : 'A script';
    if (!script.name.trim()) problems.push('A script has an empty name.');
    if (!script.description.trim()) problems.push(`${label} has no description.`);
    const uses = script.uses.map(pluginNameOf);
    for (const name of uses) {
      if (!known.has(name)) problems.push(`${label} uses unknown plugin "${name}".`);
    }
    for (const name of duplicatesOf(uses)) problems.push(`${label} lists plugin "${name}" more than once.`);
  }

  const knownScripts = new Set(scriptNames);
  for (const [name, steps] of Object.entries(config.sequences ?? {})) {
    if (!steps.length) problems.push(`Sequence "${name}" is empty.`);
    for (const step of steps) {
      if (!knownScripts.has(step)) problems.push(`Sequence "${name}" names unknown script "${step}".`);
    }
  }
  return problems;
};
