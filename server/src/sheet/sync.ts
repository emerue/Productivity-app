import { dayTaskIds, logicalDate } from '@frog/shared';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from '../store/atomic.js';
import type { ChangeListener, Logger, StoreManager } from '../store/manager.js';
import { listRow, taskRow } from './rows.js';

/**
 * One-way sync of tasks and lists to a Google Sheet through an Apps Script web app.
 *
 * Changed task ids (from any device's sync, the nightly jobs or an import) go
 * into a queue that is saved to `sheet-queue.json`, so nothing is lost on a
 * restart or while Google is unreachable. A worker sends the current version of
 * each queued task in batches and retries with backoff. Nothing here blocks a
 * sync request: a failure only leaves tasks queued.
 */

export interface SheetSyncOptions {
  url: string;
  secret: string;
  dataDir: string;
  manager: StoreManager;
  logger: Logger;
  fetchFn?: typeof fetch;
  /** Wait after a change before sending, so a burst of edits goes in one request. */
  debounceMs?: number;
  batchSize?: number;
  firstRetryMs?: number;
  maxRetryMs?: number;
  /** How often to check for a new day (refreshes `in_my_day`). */
  dayCheckMs?: number;
  requestTimeoutMs?: number;
  now?: () => Date;
}

export interface SheetStatus {
  enabled: boolean;
  pending: number;
  sending: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  nextAttemptAt: string | null;
}

type Kind = 'tasks' | 'lists';

/** v1 (tasks only) is still read, so an upgrade never drops queued tasks. */
type QueueFile = { version: 1; tasks: string[] } | { version: 2; items: string[] };

export class SheetSync {
  /** `tasks:<id>` / `lists:<id>` → edit counter, so a key re-queued mid-send isn't dropped on success. */
  private readonly pending = new Map<string, number>();
  private seq = 0;
  private timer: NodeJS.Timeout | null = null;
  private dayTimer: NodeJS.Timeout | null = null;
  private sending: Promise<void> | null = null;
  private failures = 0;
  private stopped = false;
  private unsubscribe: (() => void) | null = null;
  private lastDay: string;
  private persistChain: Promise<void> = Promise.resolve();
  private state = {
    lastSuccessAt: null as string | null,
    lastError: null as string | null,
    lastErrorAt: null as string | null,
    nextAttemptAt: null as string | null,
  };
  private readonly o: Required<Omit<SheetSyncOptions, 'fetchFn' | 'now'>> & {
    fetchFn: typeof fetch;
    now: () => Date;
  };
  readonly queueFile: string;

  private constructor(opts: SheetSyncOptions) {
    this.o = {
      debounceMs: 5_000,
      batchSize: 200,
      firstRetryMs: 30_000,
      maxRetryMs: 30 * 60_000,
      dayCheckMs: 10 * 60_000,
      requestTimeoutMs: 30_000,
      ...opts,
      fetchFn: opts.fetchFn ?? fetch,
      now: opts.now ?? (() => new Date()),
    };
    this.queueFile = path.join(opts.dataDir, 'sheet-queue.json');
    this.lastDay = this.today();
  }

  /** Loads the saved queue, listens for changes and starts sending. */
  static async start(opts: SheetSyncOptions): Promise<SheetSync> {
    const sync = new SheetSync(opts);
    await sync.loadQueue();
    sync.unsubscribe = opts.manager.onChange(sync.onStoreChange);
    sync.dayTimer = setInterval(() => sync.checkNewDay(), sync.o.dayCheckMs);
    sync.dayTimer.unref?.();
    if (sync.pending.size > 0) sync.schedule(sync.o.debounceMs);
    return sync;
  }

  private today(): string {
    return logicalDate(this.o.now(), this.o.manager.store.settings);
  }

  // -------------------------------------------------------------------------
  // Queue

  enqueue(ids: Iterable<string>, kind: Kind = 'tasks'): number {
    let added = 0;
    for (const id of ids) {
      this.pending.set(`${kind}:${id}`, ++this.seq);
      added++;
    }
    if (added > 0) {
      this.persist();
      if (!this.sending) this.schedule(this.o.debounceMs);
    }
    return added;
  }

  /** Full resync: every task and list the store still holds. Returns the task count. */
  enqueueAll(): number {
    this.enqueueLists();
    return this.enqueue(Object.keys(this.o.manager.store.tasks));
  }

  /** Every list: open/done counts and display order depend on the others. */
  private enqueueLists(): void {
    this.enqueue(Object.keys(this.o.manager.store.lists), 'lists');
  }

  private openTaskIds(): string[] {
    return Object.values(this.o.manager.store.tasks)
      .filter((t) => !t.deleted && t.status === 'open')
      .map((t) => t.id);
  }

  private readonly onStoreChange: ChangeListener = (kind, key) => {
    const store = this.o.manager.store;
    switch (kind) {
      case 'tasks':
        this.enqueue([key]);
        this.enqueueLists(); // its list's counts (and the old list's, after a move)
        break;
      case 'lists':
        // A rename changes the tags column of every task in the list; focus
        // or order changes move every list's position.
        this.enqueue(
          Object.values(store.tasks)
            .filter((t) => t.listId === key)
            .map((t) => t.id),
        );
        this.enqueueLists();
        break;
      case 'days':
        // My Day changed: refresh in_my_day. Removals don't touch the task, so
        // resend every open task rather than guess which ones left.
        if (key === this.today()) this.enqueue(this.openTaskIds());
        break;
      case 'focusSessions': {
        // A logged session changes its task's time spent.
        const session = store.focusSessions[key];
        if (session) this.enqueue([session.taskId]);
        break;
      }
      case 'all':
        this.enqueueAll();
        break;
      default:
        break;
    }
  };

  /** A new day empties My Day, which changes in_my_day for its tasks. */
  private checkNewDay(): void {
    const today = this.today();
    if (today === this.lastDay) return;
    const yesterday = this.o.manager.store.days[this.lastDay];
    this.lastDay = today;
    this.enqueue([...dayTaskIds(yesterday), ...this.openTaskIds()]);
  }

  private async loadQueue(): Promise<void> {
    if (!existsSync(this.queueFile)) return;
    try {
      const data = JSON.parse(await readFile(this.queueFile, 'utf8')) as QueueFile;
      const keys = data.version === 2 ? data.items : (data.tasks ?? []).map((id) => `tasks:${id}`);
      for (const key of keys) this.pending.set(key, ++this.seq);
    } catch (err) {
      // A corrupt queue only costs a resync; never block startup on it.
      this.o.logger.error('Sheet queue unreadable; use "Sync all to Sheet"', err);
    }
  }

  private persist(): Promise<void> {
    const data: QueueFile = { version: 2, items: [...this.pending.keys()] };
    this.persistChain = this.persistChain
      .then(() => writeFileAtomic(this.queueFile, JSON.stringify(data)))
      .catch((err: unknown) => this.o.logger.error('Failed to save sheet queue', err));
    return this.persistChain;
  }

  // -------------------------------------------------------------------------
  // Sending

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.state.nextAttemptAt = new Date(this.o.now().getTime() + delayMs).toISOString();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delayMs);
    this.timer.unref?.();
  }

  /** Sends queued tasks until the queue is empty or a send fails. */
  flush(): Promise<void> {
    if (this.sending) return this.sending;
    this.sending = this.flushLoop().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async flushLoop(): Promise<void> {
    this.state.nextAttemptAt = null;
    while (!this.stopped && this.pending.size > 0) {
      const batch = [...this.pending.entries()].slice(0, this.o.batchSize);
      const store = this.o.manager.store;
      const now = this.o.now();
      // A task purged from the store (30-day tombstone expiry) already shows
      // as deleted in the sheet; there's nothing left to send for it.
      const ids = (kind: Kind) =>
        batch
          .filter(([key]) => key.startsWith(`${kind}:`))
          .map(([key]) => key.slice(kind.length + 1));
      const taskRows = ids('tasks')
        .map((id) => store.tasks[id])
        .filter((t): t is NonNullable<typeof t> => t !== undefined)
        .map((t) => taskRow(t, store, now));
      const listRows = ids('lists')
        .map((id) => store.lists[id])
        .filter((l): l is NonNullable<typeof l> => l !== undefined)
        .map((l) => listRow(l, store));
      try {
        if (taskRows.length > 0) await this.post({ kind: 'tasks', rows: taskRows });
        if (listRows.length > 0) await this.post({ kind: 'lists', rows: listRows });
      } catch (err) {
        this.failures++;
        const message = err instanceof Error ? err.message : String(err);
        this.state.lastError = message;
        this.state.lastErrorAt = this.o.now().toISOString();
        const wait = Math.min(
          this.o.maxRetryMs,
          this.o.firstRetryMs * 2 ** Math.min(this.failures - 1, 10),
        );
        this.o.logger.error(`Sheet sync failed (retry in ${Math.round(wait / 1000)}s): ${message}`);
        this.schedule(wait);
        return;
      }
      for (const [id, n] of batch) if (this.pending.get(id) === n) this.pending.delete(id);
      this.failures = 0;
      this.state.lastSuccessAt = this.o.now().toISOString();
      this.state.lastError = null;
      this.state.lastErrorAt = null;
      await this.persist();
    }
  }

  private async post(payload: { kind: Kind; rows: unknown[] }): Promise<void> {
    const res = await this.o.fetchFn(this.o.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Apps Script can't read request headers, so the secret travels in the body.
      body: JSON.stringify({ secret: this.o.secret, ...payload }),
      redirect: 'follow',
      signal: AbortSignal.timeout(this.o.requestTimeoutMs),
    });
    const text = await res.text();
    let body: { ok?: boolean; error?: string } | null = null;
    try {
      body = JSON.parse(text) as { ok?: boolean; error?: string };
    } catch {
      // Google answers with an HTML page when the web app isn't public.
    }
    if (!res.ok) throw new Error(`Apps Script answered HTTP ${res.status}`);
    if (!body) {
      throw new Error(
        'Apps Script returned a web page, not JSON. Redeploy it with "Who has access: Anyone".',
      );
    }
    if (body.ok !== true) throw new Error(`Apps Script refused: ${body.error ?? 'unknown error'}`);
  }

  // -------------------------------------------------------------------------

  status(): SheetStatus {
    return {
      enabled: true,
      pending: this.pending.size,
      sending: this.sending !== null,
      ...this.state,
    };
  }

  /** Stops timers and saves the queue (call on shutdown). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.dayTimer) clearInterval(this.dayTimer);
    this.unsubscribe?.();
    await this.persist();
  }
}
