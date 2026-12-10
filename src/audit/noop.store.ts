import type { AuditStore } from '../oneshot.type.js';

/**
 * An audit store that records nothing (the default when a project passes none).
 */
export const noopAuditStore: AuditStore = {
  start: async () => {},
  finish: async () => {},
  list: async () => [],
};
