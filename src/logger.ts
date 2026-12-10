import type { RunnerLogger } from './script-runner.type.js';

/**
 * A logger that prefixes every line with a label, e.g. "[migrate:verdicts] Found 3 firms".
 * @param logger The project's logger.
 * @param label A script or plugin name, or "runner".
 * @returns The prefixed logger.
 */
export const prefixedLogger = (logger: RunnerLogger, label: string): RunnerLogger => ({
  info: (message) => logger.info(`[${label}] ${message}`),
  error: (message) => logger.error(`[${label}] ${message}`),
});

/**
 * The default logger: stdout and stderr.
 */
export const consoleLogger: RunnerLogger = {
  info: (message) => process.stdout.write(`${message}\n`),
  error: (message) => process.stderr.write(`${message}\n`),
};

/**
 * The default error description: the error's message, never anything else on it.
 * @param error Whatever was caught.
 * @returns One line.
 */
export const defaultDescribeError = (error: unknown) => (error instanceof Error ? error.message : 'unknown error');
