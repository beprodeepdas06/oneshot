// Default audit store: one JSON line when a script starts and one when it finishes, joined by the run's id, appended
// to a local file. A start with no finish (a crash, a killed process) reads back as "interrupted".
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AuditStatus } from '../script-runner.type.js';
import type { AuditFinishRecord, AuditRecord, AuditStartRecord, AuditStore } from '../script-runner.type.js';

type AuditLine = ({ event: 'start' } & AuditStartRecord) | ({ event: 'finish' } & AuditFinishRecord);

// The record without its `event` marker
const withoutEvent = <T extends { event: string }>(line: T) => {
  const record: Partial<T> = { ...line };
  delete record.event;
  return record as Omit<T, 'event'>;
};

const parseLine = (line: string): AuditLine | undefined => {
  try {
    const parsed = JSON.parse(line) as AuditLine;
    return parsed.event === 'start' || parsed.event === 'finish' ? parsed : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Creates the JSONL audit store. The folder is created on the first write.
 * @param options.file Path of the .jsonl file, e.g. ".script-runs/runs.jsonl".
 * @returns The audit store.
 */
export const createJsonlAuditStore = ({ file }: { file: string }): AuditStore => {
  const append = async (line: AuditLine) => {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
  };

  return {
    start: (record) => append({ event: 'start', ...record }),
    finish: (record) => append({ event: 'finish', ...record }),
    list: async ({ script, limit }) => {
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch (error) {
        if ((error as { code?: unknown }).code === 'ENOENT') return [];
        throw error;
      }
      const runs = new Map<string, AuditRecord>();
      for (const line of text.split('\n')) {
        const parsed = line.trim() ? parseLine(line) : undefined;
        if (!parsed) continue;
        if (parsed.event === 'start') {
          const start = withoutEvent(parsed);
          runs.set(start.id, { ...start, status: AuditStatus.INTERRUPTED });
        } else {
          const finish = withoutEvent(parsed);
          const run = runs.get(finish.id);
          if (run) runs.set(finish.id, { ...run, ...finish });
        }
      }
      return [...runs.values()]
        .filter((run) => !script || run.script === script)
        .sort((a, b) => b.started_at.localeCompare(a.started_at))
        .slice(0, limit);
    },
  };
};
