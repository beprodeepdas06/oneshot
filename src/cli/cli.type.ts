import type { RunnerConfig } from '../oneshot.type.js';

// Shared by the commands of one CLI invocation: the config, and the exit code runCli returns
export type CliState = {
  config: RunnerConfig;
  exitCode: number;
};
