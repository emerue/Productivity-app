import { newList, newTask, type Store, type Task } from '@frog/shared';
import { describe, expect, it } from 'vitest';
import { inQuietHours, pushesDue, type PushState } from '../src/push/rules.js';
import { PushService } from '../src/push/service.js';
import type { StoreManager } from '../src/store/manager.js';
import { openManager, quietLogger, startServer, tempDir } from './helpers.js';

// Lagos = UTC+1. Mon 7 Dec 2026.
const at = (lagosHHMM: string, date = '2026-12-07') => {
  const [h, m] = lagosHHMM.split(':').map(Number) as [number, number];
  return new Date(
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(5, 7)) - 1,
      Number(date.slice(8, 10)),
      h - 1,
      m,
    ),
  );
};
const fresh = (): PushState => ({ sent: {}, lastTimerActivity: null });

async function setup(extra: (m: StoreManager, listId: string) => { tasks?: Task[] } = () => ({})) {
  const m = await openManager();
  const list = {
    ...newList('Acecore', 0, '2026-12-01T00:00:00.000Z'),
    focus: true,
    schedule: { days: [1, 2, 3, 4, 5], start: '20:00', end: '21:00' },
  };
  m.mutate((s) => {
    s.lists[list.id] = list;
    for (const t of extra(m, list.id).tasks ?? []) s.tasks[t.id] = t;
  });
  return { m, listId: list.id };
}
const task = (title: string, listId: string, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title, listId, important: false }, '2026-12-01T00:00:00.000Z'),
  ...extra,
});
const withSettings = (s: Store, patch: Partial<Store['settings']>): Store => ({
  ...s,
  settings: { ...s.settings, ...patch },
});

describe('quiet hours', () => {
  it('defaults to 22:30–07:00 in Lagos, across midnight', async () => {
    const { m } = await setup();
    expect(inQuietHours(m.store, at('22:29'))).toBe(false);
    expect(inQuietHours(m.store, at('22:30'))).toBe(true);
    expect(inQuietHours(m.store, at('03:00'))).toBe(true);
    expect(inQuietHours(m.store, at('07:00'))).toBe(false);
    expect(
      inQuietHours(withSettings(m.store, { quietStart: '13:00', quietEnd: '14:00' }), at('13:30')),
    ).toBe(true);
  });

  it('sends nothing in quiet hours', async () => {
    const { m } = await setup((_, l) => ({
      tasks: [task('Late', l, { due: '2026-12-07', dueTime: '23:00' })],
    }));
    expect(pushesDue(m.store, at('23:01'), fresh())).toEqual([]);
  });
});

describe('block start and idle nudge', () => {
  it('prompts once at the block start with the top task and a Start action', async () => {
    const { m, listId } = await setup((_, l) => ({
      tasks: [task('Ship pricing page', l, { due: '2026-12-07' })],
    }));
    const p = pushesDue(m.store, at('20:01'), fresh());
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({
      type: 'blockStart',
      title: 'Acecore time',
      body: 'Start Ship pricing page?',
      url: '/now',
      key: `block:${listId}@2026-12-07T20:00`,
    });
    expect(p[0]!.startTaskId).toBeTruthy();
    expect(pushesDue(m.store, at('20:02'), { ...fresh(), sent: { [p[0]!.key]: 'x' } })).toEqual([]);
    expect(pushesDue(m.store, at('20:06'), fresh()).some((x) => x.type === 'blockStart')).toBe(
      false,
    );
  });

  it('nudges after 10 idle minutes in a block, at most once per half hour', async () => {
    const { m } = await setup((_, l) => ({ tasks: [task('A', l, { due: '2026-12-07' })] }));
    expect(pushesDue(m.store, at('20:09'), fresh()).some((p) => p.type === 'idle')).toBe(false);
    const n = pushesDue(m.store, at('20:10'), fresh()).find((p) => p.type === 'idle')!;
    expect(n.title).toBe('No timer running in Acecore');
    // Same half hour: same key, so it isn't repeated.
    expect(pushesDue(m.store, at('20:25'), fresh()).find((p) => p.type === 'idle')!.key).toBe(
      n.key,
    );
    // A timer stopped 4 minutes ago: not idle long enough.
    const recent = { ...fresh(), lastTimerActivity: at('20:21').toISOString() };
    expect(pushesDue(m.store, at('20:25'), recent).some((p) => p.type === 'idle')).toBe(false);
  });

  it('no idle nudge while a timer runs', async () => {
    const { m } = await setup((_, l) => ({ tasks: [task('A', l, { due: '2026-12-07' })] }));
    const t = Object.values(m.store.tasks)[0]!;
    const running = withSettings(m.store, {
      timer: {
        taskId: t.id,
        startedAt: at('20:00').toISOString(),
        pausedAt: null,
        pausedMs: 0,
        estimateMinutes: null,
      },
    });
    expect(pushesDue(running, at('20:15'), fresh()).some((p) => p.type === 'idle')).toBe(false);
  });
});

describe('due and overrun', () => {
  it('reminds at a task time and sends an 08:00 summary', async () => {
    const { m } = await setup((_, l) => ({
      tasks: [
        task('Standup', l, { due: '2026-12-07', dueTime: '09:30' }),
        task('Invoice', l, { due: '2026-12-04' }),
        task('Report', l, { due: '2026-12-07' }),
      ],
    }));
    const nine = pushesDue(m.store, at('09:31'), fresh());
    expect(nine.map((p) => p.title)).toEqual(['Due now: Standup']);
    expect(pushesDue(m.store, at('09:45'), fresh())).toEqual([]); // window passed
    const summary = pushesDue(m.store, at('08:00'), fresh()).find((p) =>
      p.key.startsWith('summary:'),
    )!;
    expect(summary.title).toBe('2 due today, 1 overdue');
  });

  it('warns once when the timer reaches twice its estimate', async () => {
    const { m } = await setup((_, l) => ({ tasks: [task('Write', l)] }));
    const t = Object.values(m.store.tasks)[0]!;
    const s = withSettings(m.store, {
      timer: {
        taskId: t.id,
        startedAt: at('10:00').toISOString(),
        pausedAt: null,
        pausedMs: 0,
        estimateMinutes: 30,
      },
    });
    expect(pushesDue(s, at('10:59'), fresh()).some((p) => p.type === 'overrun')).toBe(false);
    const o = pushesDue(s, at('11:00'), fresh()).find((p) => p.type === 'overrun')!;
    expect(o.title).toBe('Write is at twice its estimate');
  });

  it('respects switched-off types', async () => {
    const { m } = await setup((_, l) => ({
      tasks: [task('Standup', l, { due: '2026-12-07', dueTime: '09:30' })],
    }));
    const off = withSettings(m.store, {
      notify: { blockStart: true, idle: true, due: false, overrun: true },
    });
    expect(pushesDue(off, at('09:31'), fresh())).toEqual([]);
  });
});

describe('PushService', () => {
  it('switches the mode at a block start, sends to every device, drops expired ones, never repeats', async () => {
    const { m, listId } = await setup((_, l) => ({
      tasks: [task('Ship', l, { due: '2026-12-07' })],
    }));
    const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
    const dir = await tempDir();
    let now = at('20:00');
    // web-push validates the key format, so use a real (throwaway) pair.
    const webpush = (await import('web-push')).default;
    const keys = webpush.generateVAPIDKeys();
    const start = () =>
      PushService.start({
        vapid: {
          publicKey: keys.publicKey,
          privateKey: keys.privateKey,
          subject: 'mailto:test@example.com',
        },
        manager: m,
        dataDir: dir,
        logger: quietLogger,
        intervalMs: 3_600_000,
        now: () => now,
        sendFn: async (sub, payload) => {
          if (sub.endpoint.includes('gone'))
            throw Object.assign(new Error('gone'), { statusCode: 410 });
          sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
          return { statusCode: 201 };
        },
      });
    const real = await start();
    const sub = (e: string) => ({
      endpoint: `https://push.example.com/${e}`,
      keys: { p256dh: 'p', auth: 'a' },
      device: e,
    });
    real.subscribe(sub('phone'));
    real.subscribe(sub('laptop'));
    real.subscribe(sub('gone'));

    const due = await real.tick();
    expect(m.store.settings.mode).toBe(listId); // the server switched the mode
    expect(due.map((p) => p.type)).toEqual(['blockStart']);
    expect(sent.map((s) => s.endpoint).sort()).toEqual([
      'https://push.example.com/laptop',
      'https://push.example.com/phone',
    ]);
    expect(sent[0]!.payload).toMatchObject({ title: 'Acecore time', url: '/now' });
    expect(String(sent[0]!.payload.startUrl)).toMatch(/^\/focus\/t_/);
    expect(m.store.pushSubscriptions.map((s) => s.device).sort()).toEqual(['laptop', 'phone']);

    // A minute later, and after a restart (state reloaded from disk): nothing repeated.
    now = at('20:01');
    expect(await real.tick()).toEqual([]);
    real.stop();
    const again = await start();
    expect(await again.tick()).toEqual([]);
    again.stop();
    expect(sent).toHaveLength(2);
  });
});

describe('API', () => {
  it('reports push as off and refuses subscriptions when not configured', async () => {
    const s = await startServer();
    await s.login();
    expect((await s.request('GET', '/api/push')).json).toEqual({ enabled: false });
    expect(
      (
        await s.request('POST', '/api/push/subscribe', {
          endpoint: 'https://x.example/1',
          keys: { p256dh: 'p', auth: 'a' },
        })
      ).status,
    ).toBe(409);
  });

  it('needs a session', async () => {
    const s = await startServer();
    expect((await s.request('GET', '/api/push')).status).toBe(401);
  });
});

describe('real web-push request', () => {
  it('builds an encrypted, VAPID-signed request with the keys the service set', async () => {
    const crypto = await import('node:crypto');
    const webpush = (await import('web-push')).default;
    // A device's keys, as a browser creates them.
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const device = {
      endpoint: 'https://web.push.apple.com/QGxyz',
      keys: {
        p256dh: ecdh.getPublicKey().toString('base64url'),
        auth: crypto.randomBytes(16).toString('base64url'),
      },
    };
    const keys = webpush.generateVAPIDKeys();
    const { m } = await setup();
    const svc = await PushService.start({
      vapid: {
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        subject: 'https://frog.example.com',
      },
      manager: m,
      dataDir: await tempDir(),
      logger: quietLogger,
      intervalMs: 3_600_000,
    });
    svc.stop();
    const payload = JSON.stringify({ title: 'Acecore time', body: 'Start Ship?', url: '/now' });
    const req = webpush.generateRequestDetails(device, payload, { TTL: 900, urgency: 'high' });
    expect(req.method).toBe('POST');
    expect(req.headers['Content-Encoding']).toBe('aes128gcm');
    expect(String(req.headers.Authorization)).toMatch(
      new RegExp(`^vapid t=.+, k=${keys.publicKey}$`),
    );
    expect(req.headers.TTL).toBe(900);
    const body = req.body as Buffer;
    expect(body.length).toBeGreaterThan(payload.length); // encrypted + header, not plain text
    expect(body.includes(Buffer.from('Acecore'))).toBe(false);
  });
});
