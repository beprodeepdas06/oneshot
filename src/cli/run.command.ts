// Runs one or more scripts in the order given.
// Usage: run <scripts...> [--dry-run] [--continue-on-error]
import type { Command } from 'commander';
import { consoleLogger, prefixedLogger } from '../logger.js';
import { allCompleted, executeScripts } from '../executor.js';
import type { CliState } from './cli.type.js';

type RunOptions = { dryRun: boolean; continueOnError: boolean };

/**
 * Adds the `run <scripts...>` command. Unknown names are refused before anything runs.
 * @param program The commander program.
 * @param state The config and exit code.
 * @returns Nothing.
 */
export const registerRunCommand = (program: Command, state: CliState) => {
  program
    .command('run <scripts...>')
    .description('Run one or more scripts in the order given.')
    .option('--dry-run', 'Write nothing; log what would change.', false)
    .option('--continue-on-error', 'Run the remaining scripts after a failure.', false)
    .action(async (scripts: string[], options: RunOptions) => {
      const known = new Set(state.config.scripts.map((script) => script.name));
      const unknown = scripts.filter((name) => !known.has(name));
      if (unknown.length) {
        prefixedLogger(state.config.logger ?? consoleLogger, 'runner').error(
          `Unknown script(s): ${unknown.join(', ')}. Nothing was run; see the list command.`,
        );
        state.exitCode = 1;
        return;
      }
      const results = await executeScripts(state.config, {
        scriptNames: scripts,
        dryRun: options.dryRun,
        continueOnError: options.continueOnError,
        triggeredBy: 'cli',
      });
      if (!allCompleted(results)) state.exitCode = 1;
    });
};
