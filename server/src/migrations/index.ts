import { SCHEMA_VERSION } from '@frog/shared';

/**
 * Sequential schema migrations. Each one takes a raw store at `from` and
 * returns it at `from + 1`. Add new migrations to the end; never edit old ones.
 *
 * Example for a future v2:
 *   { from: 1, up: (s) => ({ ...s, schemaVersion: 2, newField: [] }) }
 */
export interface Migration {
  from: number;
  up: (store: Record<string, unknown>) => Record<string, unknown>;
}

export const migrations: Migration[] = [
  {
    // Daily redesign: the star replaces the Matrix day to day. Every task was
    // "important" by default, so stars are cleared once. A task deliberately
    // moved to Drop (not important, not urgent) is marked `dropped`, the only
    // kind auto-archive still touches. Changed tasks get a new rev so devices
    // pick the change up on their next sync.
    from: 1,
    up: (raw) => {
      const store = raw as { rev: unknown; tasks: unknown };
      // A malformed store is left for validation to reject with a clear message.
      if (typeof store.rev !== 'number' || !store.tasks || typeof store.tasks !== 'object') {
        return { ...raw, schemaVersion: 2 };
      }
      const now = new Date().toISOString();
      let rev = store.rev;
      const tasks: Record<string, Record<string, unknown>> = {};
      for (const [id, t] of Object.entries(
        store.tasks as Record<string, Record<string, unknown>>,
      )) {
        const wasDrop = t.important === false && t.urgentFlag !== true;
        if (t.important !== true && !wasDrop) {
          tasks[id] = t;
          continue;
        }
        tasks[id] = {
          ...t,
          important: false,
          ...(wasDrop && !t.deleted ? { dropped: true } : {}),
          updatedAt: now,
          rev: ++rev,
        };
      }
      return { ...raw, schemaVersion: 2, rev, tasks };
    },
  },
];

export function needsMigration(raw: Record<string, unknown>): boolean {
  return typeof raw.schemaVersion === 'number' && raw.schemaVersion < SCHEMA_VERSION;
}

export function runMigrations(raw: Record<string, unknown>): Record<string, unknown> {
  let store = raw;
  let version = typeof store.schemaVersion === 'number' ? store.schemaVersion : 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `store.json is schema v${version}, newer than this build (v${SCHEMA_VERSION}). Update the app.`,
    );
  }
  while (version < SCHEMA_VERSION) {
    const migration = migrations.find((m) => m.from === version);
    if (!migration) throw new Error(`No migration from schema v${version}.`);
    store = migration.up(store);
    version += 1;
    if (store.schemaVersion !== version)
      throw new Error(`Migration from v${version - 1} did not set v${version}.`);
  }
  return store;
}
