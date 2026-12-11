import { newTask, type Day, type SyncRequest, type Task } from '@frog/shared';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { isArchivedCompletion, listRow, taskRow } from '../src/sheet/rows.js';
import { SheetSync } from '../src/sheet/sync.js';
import type { StoreManager } from '../src/store/manager.js';
import { openManager, quietLogger, startServer, tempDir } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const NOW = new Date('2026-12-06T10:00:00.000Z'); // 11:00 in Lagos, logical day 2026-12-06

// Fixtures carry fixed timestamps; the seeded store must not be newer than them,
// or last-write-wins drops the fixture edits once the real date passes NOW.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

function push(manager: StoreManager, changes: Partial<SyncRequest['changes']>): void {
  manager.sync({
    sinceRev: manager.store.rev,
    epoch: manager.store.epoch,
    changes: { lists: [], tasks: [], days: [], focusSessions: [], ...changes },
  });
}

function listId(manager: StoreManager, name: string): string {
  return Object.values(manager.store.lists).find((l) => l.name === name)!.id;
}

function task(manager: StoreManager, title: string, extra: Partial<Task> = {}): Task {
  return { ...newTask({ title, listId: listId(manager, 'Heirs') }, NOW.toISOString()), ...extra };
}

/** A fake Apps Script endpoint: records payloads, answers with `reply`. */
function fakeScript(reply: () => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const calls: { secret: string; kind: string; rows: Record<string, unknown>[] }[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return reply();
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

/** Sends of one kind (task changes also send the lists, for their counts). */
const ofKind = (calls: { kind: string; rows: Record<string, unknown>[] }[], kind: string) =>
  calls.filter((c) => c.kind === kind);

async function startSheet(manager: StoreManager, fetchFn: typeof fetch, dataDir?: string) {
  return SheetSync.start({
    url: 'https://script.example/exec',
    secret: 's'.repeat(32),
    dataDir: dataDir ?? (await tempDir()),
    manager,
    logger: quietLogger,
    fetchFn,
    debounceMs: 60_000, // tests call flush() themselves
    firstRetryMs: 60_000,
    now: () => NOW,
  });
}

describe('config', () => {
  const base = { NODE_ENV: 'test' };
  it('is off without SHEET_URL/SHEET_SECRET', async () => {
    expect((await loadConfig(base)).sheet).toBeNull();
  });
  it('needs both values', async () => {
    await expect(loadConfig({ ...base, SHEET_URL: 'https://x' })).rejects.toThrow(/both/);
  });
  it('needs a long secret', async () => {
    await expect(
      loadConfig({ ...base, SHEET_URL: 'https://x', SHEET_SECRET: 'short' }),
    ).rejects.toThrow(/24/);
  });
  it('needs https in production', async () => {
    await expect(
      loadConfig({
        NODE_ENV: 'production',
        PASSWORD_HASH: 'x',
        SESSION_SECRET: 'x'.repeat(40),
        SHEET_URL: 'http://x',
        SHEET_SECRET: 'y'.repeat(32),
      }),
    ).rejects.toThrow(/https/);
  });
});

describe('taskRow', () => {
  it('maps a task to the sheet columns', async () => {
    const m = await openManager();
    const t = task(m, 'Monthly report', { due: '2026-12-07' });
    const day: Day = {
      date: '2026-12-06',
      frog: t.id,
      myDay: [],
      planned: true,
      plannedAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      rev: 0,
    };
    push(m, { tasks: [t], days: [day] });
    const row = taskRow(m.store.tasks[t.id]!, m.store, NOW);
    expect(row).toMatchObject({
      task_id: t.id,
      title: 'Monthly report',
      tags: 'Heirs',
      status: 'open',
      due_date: '2026-12-07',
      deleted: false,
      quadrant: 'Do', // important + due within the 2-day window
      important: true,
      in_my_day: true,
    });
  });

  it('keeps tasks archived after 90 days as completed history, not deleted', async () => {
    const m = await openManager();
    const archived = task(m, 'Old', {
      status: 'done',
      completedAt: '2026-08-01T10:00:00.000Z',
      deleted: true,
      deletedAt: '2026-11-05T03:10:00.000Z',
    });
    const removed = task(m, 'Removed', {
      status: 'done',
      completedAt: '2026-12-01T10:00:00.000Z',
      deleted: true,
      deletedAt: '2026-12-02T10:00:00.000Z',
    });
    expect(isArchivedCompletion(archived)).toBe(true);
    expect(taskRow(archived, m.store, NOW)).toMatchObject({ deleted: false, status: 'done' });
    expect(isArchivedCompletion(removed)).toBe(false);
    expect(taskRow(removed, m.store, NOW).deleted).toBe(true);
  });
});

describe('SheetSync', () => {
  it('sends changed tasks from any sync, with the secret, in one batch', async () => {
    const m = await openManager();
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn);
    const a = task(m, 'A');
    const b = task(m, 'B');
    push(m, { tasks: [a, b] });
    expect(sheet.status().pending).toBeGreaterThanOrEqual(2);
    await sheet.flush();
    const sent = ofKind(calls, 'tasks');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.secret).toBe('s'.repeat(32));
    expect(sent[0]!.rows.map((r) => r.title).sort()).toEqual(['A', 'B']);
    expect(ofKind(calls, 'lists')).toHaveLength(1); // counts changed
    expect(sheet.status()).toMatchObject({ pending: 0, lastError: null });
    await sheet.stop();
  });

  it('keeps tasks queued on failure and explains an HTML answer', async () => {
    const m = await openManager();
    let fail = true;
    const { calls, fetchFn } = fakeScript(() =>
      fail
        ? new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })
        : Response.json({ ok: true }),
    );
    const sheet = await startSheet(m, fetchFn);
    push(m, { tasks: [task(m, 'A')] });
    await sheet.flush();
    expect(sheet.status().pending).toBeGreaterThan(0);
    expect(sheet.status().lastError).toMatch(/Who has access: Anyone/);
    expect(sheet.status().nextAttemptAt).not.toBeNull();
    fail = false;
    await sheet.flush();
    expect(sheet.status()).toMatchObject({ pending: 0, lastError: null });
    expect(ofKind(calls, 'tasks')).toHaveLength(2); // the failed send, then the retry
    await sheet.stop();
  });

  it('reports a refusal from the script (wrong secret)', async () => {
    const m = await openManager();
    const { fetchFn } = fakeScript(() => Response.json({ ok: false, error: 'Unauthorized' }));
    const sheet = await startSheet(m, fetchFn);
    push(m, { tasks: [task(m, 'A')] });
    await sheet.flush();
    expect(sheet.status().lastError).toBe('Apps Script refused: Unauthorized');
    expect(sheet.status().pending).toBeGreaterThan(0);
    await sheet.stop();
  });

  it('survives a restart: the queue is saved to disk', async () => {
    const dir = await tempDir();
    const m = await openManager();
    const down = fakeScript(() => new Response('bad gateway', { status: 502 }));
    const first = await startSheet(m, down.fetchFn, dir);
    push(m, { tasks: [task(m, 'A')] });
    await first.flush();
    await first.stop();
    expect(existsSync(path.join(dir, 'sheet-queue.json'))).toBe(true);

    const up = fakeScript();
    const second = await startSheet(m, up.fetchFn, dir);
    expect(second.status().pending).toBeGreaterThan(0);
    await second.flush();
    expect(ofKind(up.calls, 'tasks')[0]!.rows[0]!.title).toBe('A');
    await second.stop();
  });

  it('a task edited while its send is in flight is sent again', async () => {
    const m = await openManager();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const titles: string[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.kind !== 'tasks') return Response.json({ ok: true });
      titles.push(body.rows[0].title);
      if (titles.length === 1) await gate;
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    const sheet = await startSheet(m, fetchFn);
    const t = task(m, 'First');
    push(m, { tasks: [t] });
    const sending = sheet.flush();
    push(m, {
      tasks: [{ ...m.store.tasks[t.id]!, title: 'Second', updatedAt: '2026-12-06T10:00:01.000Z' }],
    });
    release();
    await sending;
    await sheet.flush();
    expect(titles).toEqual(['First', 'Second']);
    expect(sheet.status().pending).toBe(0);
    await sheet.stop();
  });

  it('resends a list’s tasks when the list is renamed, and open tasks when My Day changes', async () => {
    const m = await openManager();
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn);
    const a = task(m, 'A');
    push(m, { tasks: [a] });
    await sheet.flush();

    const heirs = m.store.lists[listId(m, 'Heirs')]!;
    push(m, { lists: [{ ...heirs, name: 'Heirs Tech', updatedAt: '2026-12-06T10:00:02.000Z' }] });
    await sheet.flush();
    expect(ofKind(calls, 'tasks').at(-1)!.rows[0]).toMatchObject({
      title: 'A',
      tags: 'Heirs Tech',
    });

    push(m, {
      days: [
        {
          date: '2026-12-06',
          frog: null,
          myDay: [a.id],
          planned: false,
          plannedAt: null,
          updatedAt: '2026-12-06T10:00:03.000Z',
          rev: 0,
        },
      ],
    });
    await sheet.flush();
    expect(ofKind(calls, 'tasks').at(-1)!.rows[0]).toMatchObject({ title: 'A', in_my_day: true });
    await sheet.stop();
  });

  it('enqueueAll queues every task for a full resync', async () => {
    const m = await openManager();
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn);
    push(m, { tasks: [task(m, 'A'), task(m, 'B'), task(m, 'C')] });
    await sheet.flush();
    expect(sheet.enqueueAll()).toBe(3);
    await sheet.flush();
    expect(ofKind(calls, 'tasks').at(-1)!.rows).toHaveLength(3);
    expect(ofKind(calls, 'lists').at(-1)!.rows.length).toBe(Object.keys(m.store.lists).length);
    await sheet.stop();
  });
});

describe('listRow', () => {
  it('maps a focus list with its goal, counts and place', async () => {
    const m = await openManager();
    const id = listId(m, 'Siren');
    const siren = m.store.lists[id]!;
    push(m, {
      lists: [
        {
          ...siren,
          focus: true,
          goal: 'Launch beta',
          why: 'First paying users',
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          updatedAt: '2026-12-06T10:00:01.000Z',
        },
      ],
      tasks: [
        { ...newTask({ title: 'open', listId: id }, NOW.toISOString()) },
        {
          ...newTask({ title: 'done', listId: id }, NOW.toISOString()),
          status: 'done',
          completedAt: '2026-12-03T10:00:00.000Z',
        },
      ],
    });
    expect(listRow(m.store.lists[id]!, m.store)).toEqual({
      list_id: id,
      name: 'Siren',
      focus: true,
      goal: 'Launch beta',
      why: 'First paying users',
      period_end: '2026-12-31',
      open_tasks: 1,
      done_this_period: 1,
      deleted: false,
      order: 1, // focus lists come first
    });
    const heirs = m.store.lists[listId(m, 'Heirs')]!;
    expect(listRow(heirs, m.store)).toMatchObject({
      focus: false,
      done_this_period: null,
      order: 2,
    });
  });

  it('marks a deleted list and gives it no place', async () => {
    const m = await openManager();
    const l = m.store.lists[listId(m, 'Siren')]!;
    const row = listRow({ ...l, deleted: true, deletedAt: NOW.toISOString() }, m.store);
    expect(row).toMatchObject({ deleted: true, order: null });
  });
});

describe('SheetSync lists', () => {
  it('sends every list when focus or order changes', async () => {
    const m = await openManager();
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn);
    const siren = m.store.lists[listId(m, 'Siren')]!;
    push(m, { lists: [{ ...siren, focus: true, updatedAt: '2026-12-06T10:00:01.000Z' }] });
    await sheet.flush();
    const rows = ofKind(calls, 'lists').at(-1)!.rows;
    expect(rows).toHaveLength(Object.keys(m.store.lists).length);
    expect(rows.find((r) => r.name === 'Siren')).toMatchObject({ focus: true, order: 1 });
    await sheet.stop();
  });

  it('reads a queue file written before lists were synced', async () => {
    const dir = await tempDir();
    const m = await openManager();
    const t = task(m, 'Queued before the upgrade');
    push(m, { tasks: [t] });
    writeFileSync(
      path.join(dir, 'sheet-queue.json'),
      JSON.stringify({ version: 1, tasks: [t.id] }),
    );
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn, dir);
    await sheet.flush();
    expect(ofKind(calls, 'tasks')[0]!.rows[0]!.title).toBe('Queued before the upgrade');
    await sheet.stop();
  });
});

describe('SheetSync over real HTTP', () => {
  it('follows Google’s POST → 302 → GET reply hop with the real fetch', async () => {
    const received: string[] = [];
    const server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/macros/s/abc/exec') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          received.push(body);
          res.writeHead(302, { location: '/macros/echo?user_content_key=1' }).end();
        });
      } else if (req.method === 'GET' && req.url?.startsWith('/macros/echo')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, updated: 0, appended: 1 }));
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    try {
      const m = await openManager();
      const sheet = await SheetSync.start({
        url: `http://127.0.0.1:${port}/macros/s/abc/exec`,
        secret: 's'.repeat(32),
        dataDir: await tempDir(),
        manager: m,
        logger: quietLogger,
        debounceMs: 60_000,
        now: () => NOW,
      });
      push(m, { tasks: [task(m, 'Over the wire')] });
      await sheet.flush();
      expect(sheet.status()).toMatchObject({ pending: 0, lastError: null });
      expect(JSON.parse(received[0]!).rows[0].title).toBe('Over the wire');
      await sheet.stop();
    } finally {
      server.close();
    }
  });
});

describe('API', () => {
  it('reports sync as off and refuses a resync when not configured', async () => {
    const s = await startServer();
    await s.login();
    expect((await s.request('GET', '/api/sheet')).json).toEqual({ enabled: false });
    expect((await s.request('POST', '/api/sheet/resync')).status).toBe(409);
  });

  it('needs a session', async () => {
    const s = await startServer();
    expect((await s.request('GET', '/api/sheet')).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// The Apps Script itself, run with stand-ins for Google's services.

function loadScript(secret: string | null = 'x'.repeat(32)) {
  const grid: unknown[][] = [];
  const sheet = {
    getLastRow: () => grid.length,
    getDataRange: () => ({ getValues: () => grid.map((r) => [...r]) }),
    getRange: (_r: number, _c: number, rows: number) => ({
      setValues: (v: unknown[][]) => {
        grid.length = 0;
        grid.push(...v.slice(0, rows));
      },
    }),
    getFrozenRows: () => 1,
    setFrozenRows: () => undefined,
  };
  const ctx: Record<string, unknown> = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => secret }) },
    LockService: {
      getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: () => sheet,
        insertSheet: () => sheet,
        getSpreadsheetTimeZone: () => 'Africa/Lagos',
      }),
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text: string) => ({ setMimeType: () => JSON.parse(text) }),
    },
    Utilities: { parseDate: (v: string) => `DATE(${v})` },
  };
  const file = path.join(here, '..', '..', 'deploy', 'google-sheet', 'Code.gs');
  vm.runInNewContext(readFileSync(file, 'utf8'), ctx);
  const post = (body: unknown) =>
    (ctx.doPost as (e: unknown) => Record<string, unknown>)({
      postData: { contents: JSON.stringify(body) },
    });
  return { grid, post, ctx };
}

describe('Apps Script', () => {
  const row = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
    task_id: id,
    title,
    tags: 'Heirs',
    status: 'open',
    due_date: '2026-12-07',
    created_at: '2026-12-06T10:00:00.000Z',
    completed_at: null,
    updated_at: '2026-12-06T10:00:00.000Z',
    deleted: false,
    quadrant: 'Do',
    important: true,
    in_my_day: false,
    ...extra,
  });

  it('rejects a missing or wrong secret, and a missing Script Property', () => {
    expect(loadScript().post({ kind: 'tasks', rows: [] })).toMatchObject({ ok: false });
    expect(loadScript().post({ secret: 'nope', kind: 'tasks', rows: [] }).error).toBe(
      'Unauthorized',
    );
    expect(loadScript(null).post({ secret: 'x', kind: 'tasks', rows: [] }).error).toMatch(
      /FROG_SECRET/,
    );
  });

  it('appends new rows, updates by task_id, never removes rows', () => {
    const s = loadScript();
    const secret = 'x'.repeat(32);
    expect(s.post({ secret, kind: 'tasks', rows: [row('t_1', 'A'), row('t_2', 'B')] })).toEqual({
      ok: true,
      updated: 0,
      appended: 2,
    });
    expect(s.post({ secret, kind: 'tasks', row: row('t_1', 'A2', { deleted: true }) })).toEqual({
      ok: true,
      updated: 1,
      appended: 0,
    });
    expect(s.grid).toHaveLength(3); // header + 2
    expect(s.grid[0]![0]).toBe('task_id');
    expect(s.grid[1]!.slice(0, 2)).toEqual(['t_1', 'A2']);
    expect(s.grid[1]![8]).toBe(true); // deleted
    expect(s.grid[2]![1]).toBe('B');
  });

  it('writes dates as date cells and never lets a title become a formula', () => {
    const s = loadScript();
    s.post({ secret: 'x'.repeat(32), kind: 'tasks', rows: [row('t_1', '=HYPERLINK("x")')] });
    expect(s.grid[1]![1]).toBe('\'=HYPERLINK("x")');
    expect(s.grid[1]![4]).toBe('DATE(2026-12-07)');
    // The script runs in its own realm, so compare by tag rather than instanceof.
    expect(Object.prototype.toString.call(s.grid[1]![5])).toBe('[object Date]');
    expect(s.grid[1]![6]).toBe(''); // completed_at null
  });

  it('upserts lists by list_id with period_end as a date', () => {
    const s = loadScript();
    const secret = 'x'.repeat(32);
    const list = {
      list_id: 'l_1',
      name: 'Acecore',
      focus: true,
      goal: 'Ship',
      why: 'Users',
      period_end: '2026-12-31',
      open_tasks: 3,
      done_this_period: 2,
      deleted: false,
      order: 1,
    };
    expect(s.post({ secret, kind: 'lists', rows: [list] })).toMatchObject({
      ok: true,
      appended: 1,
    });
    expect(s.post({ secret, kind: 'lists', rows: [{ ...list, open_tasks: 2 }] })).toMatchObject({
      ok: true,
      updated: 1,
    });
    expect(s.grid[0]![0]).toBe('list_id');
    expect(s.grid[1]![5]).toBe('DATE(2026-12-31)');
    expect(s.grid[1]![6]).toBe(2);
  });

  it('builds dashboard formulas for every block the brief asks for', () => {
    const { ctx } = loadScript();
    const f = (ctx.dashboardFormulas as () => Record<string, string>)();
    expect(f.A5).toContain('Lists!C2:C=TRUE'); // one row per focus list
    expect(f.A5).toContain('Lists!F2:F-TODAY()'); // days left
    expect(f.G4).toContain('group by C'); // open per list
    expect(f.K4).toContain('"done"'); // completed this week
    expect(f.K5).toContain('"<"&TODAY()'); // overdue
    expect(f.Q4).toContain('"Acecore"'); // Acecore view
  });
});

describe('daily redesign columns', () => {
  it('sends time spent, estimate, due time, and "Triage" for unfiled tasks', async () => {
    const m = await openManager();
    const t = task(m, 'Pricing page', {
      due: '2026-12-06',
      dueTime: '15:00',
      estimateMinutes: 30,
      triage: true,
    });
    push(m, {
      tasks: [t],
      focusSessions: [
        {
          id: 'f_session1',
          taskId: t.id,
          start: '2026-12-06T09:00:00.000Z',
          plannedMinutes: 30,
          actualMinutes: 25.5,
          completed: false,
          rev: 0,
        },
      ],
    });
    expect(taskRow(m.store.tasks[t.id]!, m.store, NOW)).toMatchObject({
      tags: 'Triage',
      time_spent_minutes: 25.5,
      estimate_minutes: 30,
      due_time: '15:00',
    });
  });

  it('a logged session re-sends its task', async () => {
    const m = await openManager();
    const { calls, fetchFn } = fakeScript();
    const sheet = await startSheet(m, fetchFn);
    const t = task(m, 'Timed');
    push(m, { tasks: [t] });
    await sheet.flush();
    push(m, {
      focusSessions: [
        {
          id: 'f_session2',
          taskId: t.id,
          start: '2026-12-06T09:00:00.000Z',
          plannedMinutes: 0,
          actualMinutes: 12,
          completed: true,
          rev: 0,
        },
      ],
    });
    await sheet.flush();
    expect(ofKind(calls, 'tasks').at(-1)!.rows[0]).toMatchObject({
      title: 'Timed',
      time_spent_minutes: 12,
    });
    await sheet.stop();
  });
});
