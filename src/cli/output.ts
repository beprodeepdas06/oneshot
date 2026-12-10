// Plain-text lines for the list and history commands (also shown in the interactive menu).
import type { AuditRecord, RunnerConfig } from '../script-runner.type.js';
import { pluginNameOf } from '../plugin-manager.js';

/**
 * Writes lines to stdout (command output, not log lines).
 * @param text The text to print.
 * @returns Nothing.
 */
export const print = (text: string) => {
  process.stdout.write(`${text}\n`);
};

/**
 * Every script in menu order: type, name, plugins and description.
 * @param config The runner config.
 * @returns The text, or a line saying there are none.
 */
export const scriptsText = (config: RunnerConfig) =>
  config.scripts.length
    ? config.scripts
        .map((script) => {
          const uses = script.uses.map(pluginNameOf);
          const head = `${script.type ? `[${script.type}] ` : ''}${script.name}`;
          return `${head} · plugins: ${uses.length ? uses.join(', ') : 'none'}\n  ${script.description}`;
        })
        .join('\n\n')
    : 'No scripts registered.';

/**
 * Every named sequence with its steps.
 * @param config The runner config.
 * @returns The text, or a line saying there are none.
 */
export const sequencesText = (config: RunnerConfig) => {
  const entries = Object.entries(config.sequences ?? {});
  return entries.length
    ? entries
        .map(([name, steps]) => `${name}\n${steps.map((step, i) => `  ${i + 1}. ${step}`).join('\n')}`)
        .join('\n\n')
    : 'No sequences registered.';
};

/**
 * Audit records, one line each (newest first), with the error on the next line.
 * @param records What the audit store listed.
 * @returns The text, or a line saying there are none.
 */
export const historyText = (records: AuditRecord[]) =>
  records.length
    ? records
        .map((record) => {
          const when = record.started_at.replace('T', ' ').slice(0, 19);
          const duration = record.duration_ms === undefined ? '-' : `${record.duration_ms} ms`;
          const line = [
            when,
            record.status.padEnd(11),
            record.script,
            record.dry_run ? 'dry run' : 'real',
            duration,
            record.actor,
            record.sequence ? `sequence ${record.sequence}` : record.triggered_by,
          ].join('  ');
          return record.error ? `${line}\n  ${record.error}` : line;
        })
        .join('\n')
    : 'No runs recorded.';
