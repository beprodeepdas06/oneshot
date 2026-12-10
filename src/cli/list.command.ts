// Lists scripts and sequences without a menu (nothing connects).
// Usage: list
import type { Command } from 'commander';
import { print, scriptsText, sequencesText } from './output.js';
import type { CliState } from './cli.type.js';

/**
 * Adds the `list` command.
 * @param program The commander program.
 * @param state The config.
 * @returns Nothing.
 */
export const registerListCommand = (program: Command, state: CliState) => {
  program
    .command('list')
    .description('List the scripts and sequences.')
    .action(() => {
      print(`Scripts\n\n${scriptsText(state.config)}\n\nSequences\n\n${sequencesText(state.config)}`);
    });
};
