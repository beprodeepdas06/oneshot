// Interactive mode (the default when no command is given): pick scripts or a sequence, choose dry run, see the plan
// (scripts and the plugins that will start), confirm, run. Picked scripts run in menu order, whatever order they
// were ticked in. Dry run is preselected and the final confirm defaults to No. Nothing starts before that confirm.
import type { Command } from 'commander';
import { cancel, confirm, intro, isCancel, log, multiselect, note, outro, select } from '@clack/prompts';
import { ScriptRunStatus } from '../script-runner.type.js';
import type { AnyPlugin, ScriptRunResult } from '../script-runner.type.js';
import { allCompleted, executeScripts } from '../executor.js';
import { resolvePlugins } from '../plugin-manager.js';
import { historyText, scriptsText, sequencesText } from './output.js';
import type { CliState } from './cli.type.js';

const MenuAction = {
  RUN_SCRIPTS: 'run_scripts',
  RUN_SEQUENCE: 'run_sequence',
  LIST_SCRIPTS: 'list_scripts',
  LIST_SEQUENCES: 'list_sequences',
  HISTORY: 'history',
} as const;
type MenuAction = (typeof MenuAction)[keyof typeof MenuAction];

const CANCELLED = 'Cancelled. Nothing was run.';
const HISTORY_LIMIT = 10;

const summaryOf = (scriptNames: string[], results: ScriptRunResult[]) =>
  scriptNames
    .map((name) => {
      const result = results.find((item) => item.script_name === name);
      if (!result) return `- ${name}: skipped`;
      if (result.status === ScriptRunStatus.COMPLETED) return `✓ ${name}: completed in ${result.duration_ms} ms`;
      return `✗ ${name}: failed (${result.error ?? 'unknown error'})`;
    })
    .join('\n');

// One line per plugin the scripts will start, with what it connects to (or its dry-run behaviour)
const pluginLinesOf = async (state: CliState, scriptNames: string[], dryRun: boolean) => {
  const uses = state.config.scripts.filter((script) => scriptNames.includes(script.name)).flatMap((s) => s.uses);
  const byName = new Map<string, AnyPlugin>(state.config.plugins.map((plugin) => [plugin.name, plugin]));
  const lines: string[] = [];
  for (const { name } of resolvePlugins(state.config.plugins, uses)) {
    const plugin = byName.get(name);
    const mode = plugin?.dryRun ?? 'real';
    let detail: string | undefined;
    if (dryRun && mode === 'skip') detail = 'not started in a dry run';
    else if (dryRun && typeof mode === 'function') detail = 'dry-run stub';
    else {
      try {
        detail = plugin?.describe ? await plugin.describe() : undefined;
      } catch {
        detail = undefined;
      }
    }
    lines.push(`• ${name}${detail ? `: ${detail}` : ''}`);
  }
  return lines;
};

// Asks dry run and confirmation, then runs. Returns without running when cancelled or not confirmed
const confirmAndRun = async (state: CliState, scriptNames: string[], triggeredBy: string, sequenceName?: string) => {
  const dryRun = await confirm({ message: 'Dry run? (writes nothing)', initialValue: true });
  if (isCancel(dryRun)) return cancel(CANCELLED);

  const steps = scriptNames.map((name, i) => `${i + 1}. ${name}`).join('\n');
  const plugins = await pluginLinesOf(state, scriptNames, dryRun);
  const pluginsText = plugins.length ? `Starts:\n${plugins.join('\n')}` : 'Starts no plugins.';
  const mode = dryRun ? 'Dry run: nothing is written.' : 'These scripts make REAL changes.';
  note(`${steps}\n\n${pluginsText}\n\n${mode}`, 'Plan');

  const confirmed = await confirm({ message: 'Run now?', initialValue: false });
  if (isCancel(confirmed) || !confirmed) return cancel(CANCELLED);

  const results = await executeScripts(state.config, {
    scriptNames,
    dryRun,
    continueOnError: false,
    triggeredBy,
    ...(sequenceName ? { sequenceName } : {}),
  });
  note(summaryOf(scriptNames, results), 'Result');
  if (!allCompleted(results)) state.exitCode = 1;
};

const runScripts = async (state: CliState) => {
  const { scripts } = state.config;
  if (!scripts.length) return log.warn('No scripts registered.');
  const picked = await multiselect<string>({
    message: 'Scripts to run (Space to tick, Enter to confirm):',
    options: scripts.map((script) => ({
      value: script.name,
      label: `${script.type ? `[${script.type}] ` : ''}${script.name}`,
      hint: script.description,
    })),
    required: true,
  });
  if (isCancel(picked)) return cancel(CANCELLED);
  const scriptNames = scripts.map((script) => script.name).filter((name) => picked.includes(name));
  await confirmAndRun(state, scriptNames, 'interactive');
};

const runSequence = async (state: CliState) => {
  const sequences = state.config.sequences ?? {};
  const names = Object.keys(sequences);
  if (!names.length) return log.warn('No sequences registered.');
  const name = await select<string>({
    message: 'Sequence to run:',
    options: names.map((item) => ({ value: item, label: item, hint: (sequences[item] ?? []).join(' → ') })),
  });
  if (isCancel(name)) return cancel(CANCELLED);
  const sequence = sequences[name] ?? [];
  if (!sequence.length) return log.warn('That sequence is empty.');
  await confirmAndRun(state, [...sequence], `sequence:${name}`, name);
};

const showHistory = async (state: CliState) => {
  if (!state.config.audit) return log.warn('No audit store is configured, so no runs are recorded.');
  note(historyText(await state.config.audit.list({ limit: HISTORY_LIMIT })), `Last ${HISTORY_LIMIT} runs`);
};

/**
 * Adds the default `interactive` command (runs when no command is given).
 * @param program The commander program.
 * @param state The config and exit code.
 * @returns Nothing.
 */
export const registerInteractiveCommand = (program: Command, state: CliState) => {
  program
    .command('interactive', { isDefault: true })
    .description('Pick scripts or a sequence from a menu.')
    .action(async () => {
      intro(state.config.name);
      const action = await select<MenuAction>({
        message: 'What do you want to do?',
        options: [
          { value: MenuAction.RUN_SCRIPTS, label: 'Run script(s)' },
          { value: MenuAction.RUN_SEQUENCE, label: 'Run a named sequence' },
          { value: MenuAction.LIST_SCRIPTS, label: 'List scripts' },
          { value: MenuAction.LIST_SEQUENCES, label: 'List sequences' },
          { value: MenuAction.HISTORY, label: 'Recent runs' },
        ],
      });
      if (isCancel(action)) return cancel(CANCELLED);

      if (action === MenuAction.RUN_SCRIPTS) await runScripts(state);
      else if (action === MenuAction.RUN_SEQUENCE) await runSequence(state);
      else if (action === MenuAction.LIST_SCRIPTS) note(scriptsText(state.config), 'Scripts');
      else if (action === MenuAction.LIST_SEQUENCES) note(sequencesText(state.config), 'Sequences');
      else await showHistory(state);
      outro('Done.');
    });
};
