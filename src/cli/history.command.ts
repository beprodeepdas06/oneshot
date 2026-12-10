// Shows recorded runs from the audit store, newest first.
// Usage: history [script] [--limit 20]
import type { Command } from 'commander';
import { historyText, print } from './output.js';
import type { CliState } from './cli.type.js';

const DEFAULT_LIMIT = 20;

/**
 * Adds the `history [script]` command.
 * @param program The commander program.
 * @param state The config.
 * @returns Nothing.
 */
export const registerHistoryCommand = (program: Command, state: CliState) => {
  program
    .command('history [script]')
    .description('Show recorded runs, newest first.')
    .option('--limit <n>', 'How many runs to show.', String(DEFAULT_LIMIT))
    .action(async (script: string | undefined, options: { limit: string }) => {
      if (!state.config.audit) {
        print('No audit store is configured, so no runs are recorded.');
        return;
      }
      const limit = Number.parseInt(options.limit, 10);
      const records = await state.config.audit.list({
        ...(script ? { script } : {}),
        limit: Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_LIMIT,
      });
      print(historyText(records));
    });
};
