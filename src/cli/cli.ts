// The runner's command line: validates the config first (every problem listed, nothing else runs), then parses the
// commands. Returns the exit code and never calls process.exit, so the project decides how to end the process.
import { Command, CommanderError } from 'commander';
import type { RunnerConfig } from '../script-runner.type.js';
import { consoleLogger, defaultDescribeError, prefixedLogger } from '../logger.js';
import { validateRunnerConfig } from '../validate.js';
import { registerHistoryCommand } from './history.command.js';
import { registerInteractiveCommand } from './interactive.command.js';
import { registerListCommand } from './list.command.js';
import { registerRunCommand } from './run.command.js';
import { registerRunSequenceCommand } from './run-sequence.command.js';
import type { CliState } from './cli.type.js';

/**
 * Runs the script runner CLI: `interactive` (default), `run`, `run-sequence`, `list`, `history`.
 * @param config Plugins, scripts, sequences, audit store, logger, error description and hooks.
 * @param argv The process arguments (default process.argv).
 * @returns The exit code: 0, or 1 when the config is invalid, a command fails or any script failed.
 */
export const runCli = async (config: RunnerConfig, argv: readonly string[] = process.argv): Promise<number> => {
  const log = prefixedLogger(config.logger ?? consoleLogger, 'runner');
  const problems = validateRunnerConfig(config);
  if (problems.length) {
    log.error(
      `The script runner config has ${problems.length} problem(s):\n${problems.map((p) => `- ${p}`).join('\n')}`,
    );
    return 1;
  }

  const state: CliState = { config, exitCode: 0 };
  // exitOverride first: subcommands copy it, so --help and parse errors throw instead of exiting the process
  const program = new Command().name('script-runner').description(`${config.name}: one-off scripts.`).exitOverride();
  registerRunCommand(program, state);
  registerRunSequenceCommand(program, state);
  registerListCommand(program, state);
  registerHistoryCommand(program, state);
  registerInteractiveCommand(program, state);

  try {
    await program.parseAsync([...argv]);
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    log.error(`Failed: ${(config.describeError ?? defaultDescribeError)(error)}`);
    return 1;
  }
  return state.exitCode;
};
