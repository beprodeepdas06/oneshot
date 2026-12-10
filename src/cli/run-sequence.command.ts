// Runs a named sequence.
// Usage: run-sequence <name> [--dry-run] [--continue-on-error]
import type { Command } from 'commander';
import { consoleLogger, prefixedLogger } from '../logger.js';
import { allCompleted, executeScripts } from '../executor.js';
import type { CliState } from './cli.type.js';

type RunSequenceOptions = { dryRun: boolean; continueOnError: boolean };

/**
 * Adds the `run-sequence <name>` command.
 * @param program The commander program.
 * @param state The config and exit code.
 * @returns Nothing.
 */
export const registerRunSequenceCommand = (program: Command, state: CliState) => {
  program
    .command('run-sequence <name>')
    .description('Run a named sequence of scripts.')
    .option('--dry-run', 'Write nothing; log what would change.', false)
    .option('--continue-on-error', 'Run the remaining scripts after a failure.', false)
    .action(async (name: string, options: RunSequenceOptions) => {
      const sequences = state.config.sequences ?? {};
      const sequence = sequences[name];
      if (!sequence?.length) {
        const known = Object.keys(sequences).join(', ') || 'none registered';
        prefixedLogger(state.config.logger ?? consoleLogger, 'runner').error(
          `Unknown or empty sequence "${name}". Sequences: ${known}`,
        );
        state.exitCode = 1;
        return;
      }
      const results = await executeScripts(state.config, {
        scriptNames: [...sequence],
        dryRun: options.dryRun,
        continueOnError: options.continueOnError,
        triggeredBy: `sequence:${name}`,
        sequenceName: name,
      });
      if (!allCompleted(results)) state.exitCode = 1;
    });
};
