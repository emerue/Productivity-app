import { createSeedStore, newTask, type Store, type Task } from '@frog/shared';
import { describe, expect, it } from 'vitest';
import {
  addTask,
  applyAction,
  findTask,
  normaliseSpoken,
  parseSpokenWhen,
  viewTasks,
} from '../src/voice/logic.js';
import { startServer } from './helpers.js';

// Friday 11 Dec 2026, 10:00 in Lagos (09:00 UTC).
const NOW = new Date('2026-12-11T09:00:00Z');
const TODAY = '2026-12-11';

function store(tasks: Partial<Task>[] = []): Store {
  const s = createSeedStore(NOW.toISOString());
  const personal = Object.values(s.lists).find((l) => l.name === 'Personal')!;
  for (const t of tasks) {
    const task = {
      ...newTask({ title: 'x', listId: personal.id, important: false }, NOW.toISOString()),
      ...t,
    };
    s.tasks[task.id] = task;
  }
  return s;
}
const listId = (s: Store, name: string) => Object.values(s.lists).find((l) => l.name === name)!.id;

describe('normaliseSpoken', () => {
  const lists = Object.values(store().lists);
  it('turns dictated times into quick-add times and drops "at"', () => {
    expect(normaliseSpoken('Call mum tomorrow at 3 PM.', lists, TODAY).input).toBe(
      'Call mum tomorrow 3pm',
    );
    expect(normaliseSpoken('Gym at 6:30 a.m.', lists, TODAY).input).toBe('Gym 6:30am');
    expect(normaliseSpoken('Pay rent next Friday', lists, TODAY).input).toBe('Pay rent Friday');
  });

  it('files "in <list>" at the end, before any date', () => {
    const r = normaliseSpoken('Review contract in Siren tomorrow', lists, TODAY);
    expect(r.input).toBe('Review contract tomorrow');
    expect(r.listId).toBe(lists.find((l) => l.name === 'Siren')!.id);
    expect(normaliseSpoken('Send deck to the Heirs list', lists, TODAY).listId).toBe(
      lists.find((l) => l.name === 'Heirs')!.id,
    );
  });

  it('leaves list names in the middle of a title alone', () => {
    const r = normaliseSpoken('Ask Siren team about invoices', lists, TODAY);
    expect(r).toEqual({ input: 'Ask Siren team about invoices', listId: null });
  });
});

describe('addTask', () => {
  it('adds to triage with the spoken date and time', () => {
    const r = addTask(store(), 'Call mum tomorrow at 3 PM', NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.task).toMatchObject({ title: 'Call mum', due: '2026-12-12', dueTime: '15:00' });
    expect(r.task!.triage).toBe(true);
    expect(r.say).toBe('Added “Call mum” to triage, tomorrow at 3pm.');
  });

  it('files into a named list', () => {
    const s = store();
    const r = addTask(s, 'Review contract in Siren', NOW);
    expect(r.ok && r.task!.listId).toBe(listId(s, 'Siren'));
    expect(r.ok && r.task!.triage).toBeFalsy();
    expect(r.say).toBe('Added “Review contract” to Siren.');
  });

  it('refuses empty or date-only input', () => {
    expect(addTask(store(), '  ', NOW)).toMatchObject({ ok: false, status: 400 });
    expect(addTask(store(), 'tomorrow', NOW)).toMatchObject({ ok: false, status: 400 });
  });
});

describe('findTask', () => {
  it('prefers exact, then prefix, then all words', () => {
    const s = store([
      { title: 'Call mum about Christmas' },
      { title: 'Call mum' },
      { title: 'Email the landlord' },
    ]);
    expect((findTask(s, 'call mum', TODAY, 'open') as Task).title).toBe('Call mum');
    expect((findTask(s, 'landlord email', TODAY, 'open') as Task).title).toBe('Email the landlord');
  });

  it('asks which one when it is a tie', () => {
    const s = store([{ title: 'Pay electricity bill' }, { title: 'Pay water bill' }]);
    const r = findTask(s, 'pay', TODAY, 'open');
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((r as { choices: string[] }).choices).toHaveLength(2);
  });

  it('breaks a tie with the one due by today', () => {
    const s = store([{ title: 'Pay electricity bill', due: TODAY }, { title: 'Pay water bill' }]);
    expect((findTask(s, 'pay', TODAY, 'open') as Task).title).toBe('Pay electricity bill');
  });

  it('says when nothing matches', () => {
    expect(findTask(store(), 'zebra', TODAY, 'open')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('applyAction', () => {
  const one = (t: Partial<Task> = {}) => {
    const s = store([{ title: 'Call mum', ...t }]);
    return { s, task: Object.values(s.tasks)[0]! };
  };

  it('completes, and says when already done', () => {
    const { s, task } = one();
    const r = applyAction(s, task, 'done', '', NOW);
    expect(r).toMatchObject({ ok: true, say: 'Done: “Call mum”.' });
    expect(r.ok && r.edit!.tasks![0]!.status).toBe('done');
    const finished = { ...task, status: 'done' as const };
    s.tasks[task.id] = finished;
    const again = applyAction(s, finished, 'done', '', NOW);
    expect(again).toMatchObject({ ok: true, edit: null });
  });

  it('moves to today, tomorrow or a spoken date and time', () => {
    const { s, task } = one();
    const today = applyAction(s, task, 'today', '', NOW);
    expect(today.ok && today.edit!.tasks![0]!.due).toBe(TODAY);
    const tom = applyAction(s, task, 'tomorrow', '9am', NOW);
    expect(tom.ok && tom.edit!.tasks![0]).toMatchObject({ due: '2026-12-12', dueTime: '09:00' });
    expect(tom.say).toBe('Moved “Call mum” to tomorrow at 9am.');
    const fri = applyAction(s, task, 'date', 'next Friday at 3 PM', NOW);
    expect(fri.ok && fri.edit!.tasks![0]).toMatchObject({ due: '2026-12-18', dueTime: '15:00' });
    expect(fri.say).toBe('Moved “Call mum” to 18 Dec at 3pm.');
    expect(applyAction(s, task, 'date', 'whenever', NOW)).toMatchObject({ ok: false, status: 400 });
  });

  it('stars, renames, files and starts the timer', () => {
    const { s, task } = one({ triage: true });
    expect(applyAction(s, task, 'star', '', NOW)).toMatchObject({ say: 'Starred “Call mum”.' });
    const renamed = applyAction(s, task, 'rename', 'Call mum and dad.', NOW);
    expect(renamed.ok && renamed.edit!.tasks![0]!.title).toBe('Call mum and dad');
    const filed = applyAction(s, task, 'list', 'siren', NOW);
    expect(filed.ok && filed.edit!.tasks![0]).toMatchObject({
      listId: listId(s, 'Siren'),
      triage: false,
    });
    expect(applyAction(s, task, 'list', 'nowhere', NOW)).toMatchObject({ ok: false, status: 404 });
    const started = applyAction(s, task, 'start', '', NOW);
    expect(started.ok && started.edit!.settings!.timer!.taskId).toBe(task.id);
  });
});

describe('parseSpokenWhen', () => {
  it('reads day-month in either order', () => {
    expect(parseSpokenWhen('12 Jan', TODAY)).toEqual({ due: '2027-01-12', time: null });
    expect(parseSpokenWhen('January 12', TODAY)).toEqual({ due: '2027-01-12', time: null });
    expect(parseSpokenWhen('5pm', TODAY)).toEqual({ due: TODAY, time: '17:00' });
  });
});

describe('viewTasks', () => {
  it('lists today and overdue with unique labels mapped to ids', () => {
    const s = store([
      { title: 'Call mum', due: TODAY },
      { title: 'Call mum', due: TODAY },
      { title: 'File taxes', due: '2026-12-01' },
      { title: 'Later', due: '2026-12-20' },
    ]);
    const r = viewTasks(s, 'today', NOW);
    expect(r.titles).toEqual(['File taxes (overdue)', 'Call mum', 'Call mum (2)']);
    expect(Object.keys(r.items)).toEqual(r.titles);
    expect(r.say).toBe('3 tasks for today.');
    expect(viewTasks(store(), 'starred', NOW).say).toBe('Nothing starred.');
  });
});

describe('/api/voice', () => {
  const TOKEN = 'v'.repeat(40);
  const auth = { headers: { authorization: `Bearer ${TOKEN}` } };

  it('is off without a token configured', async () => {
    const s = await startServer();
    const r = await s.request('POST', '/api/voice/tasks', { title: 'x' }, auth);
    expect(r.status).toBe(503);
  });

  it('rejects a missing or wrong token, then locks out after 10 tries', async () => {
    const s = await startServer({ voiceToken: TOKEN });
    expect((await s.request('GET', '/api/voice/tasks')).status).toBe(401);
    for (let i = 0; i < 9; i++) {
      const r = await s.request('GET', '/api/voice/tasks', undefined, {
        headers: { authorization: 'Bearer nope' },
      });
      expect(r.status).toBe(401);
    }
    const blocked = await s.request('GET', '/api/voice/tasks', undefined, auth);
    expect(blocked.status).toBe(429);
  });

  it('does not accept the sign-in cookie instead of the token', async () => {
    const s = await startServer({ voiceToken: TOKEN });
    await s.login();
    expect((await s.request('GET', '/api/voice/tasks')).status).toBe(401);
  });

  it('applies the voice words from Settings to titles, names and values', async () => {
    const s = await startServer({ voiceToken: TOKEN });
    s.manager.mutate((st) => {
      st.settings = {
        ...st.settings,
        voiceWords: [
          { from: 'ace core', to: 'Acecore' },
          { from: 'abzurd', to: 'ABZUURD' },
        ],
      };
    });
    const add = await s.request(
      'POST',
      '/api/voice/tasks',
      { title: 'Plan the ace core launch in abzurd' },
      auth,
    );
    expect(add.json.say).toBe('Added “Plan the Acecore launch” to ABZUURD.');
    const renamed = await s.request(
      'POST',
      '/api/voice/tasks/update',
      { task: 'acecore launch', action: 'rename', value: 'ace core launch review' },
      auth,
    );
    expect(renamed.json.say).toBe('Renamed to “Acecore launch review”.');
  });

  it('adds a task that syncs to devices, then updates it by name', async () => {
    const s = await startServer({ voiceToken: TOKEN });
    const add = await s.request('POST', '/api/voice/tasks', { title: 'Buy fuel today' }, auth);
    expect(add.status).toBe(201);
    expect(add.json.say).toBe('Added “Buy fuel” to triage, today.');
    const id = add.json.id as string;
    expect(s.manager.store.tasks[id]).toMatchObject({ title: 'Buy fuel', triage: true });
    expect(s.manager.store.tasks[id]!.rev).toBeGreaterThan(0);

    const list = await s.request('GET', '/api/voice/tasks?view=today', undefined, auth);
    expect(list.json.items).toEqual({ 'Buy fuel': id });

    const done = await s.request(
      'POST',
      '/api/voice/tasks/update',
      { task: 'buy fuel', action: 'done' },
      auth,
    );
    expect(done.json).toMatchObject({ ok: true, say: 'Done: “Buy fuel”.', id });
    expect(s.manager.store.tasks[id]!.status).toBe('done');

    const byId = await s.request('POST', '/api/voice/tasks/update', { id, action: 'reopen' }, auth);
    expect(byId.json.say).toBe('Reopened “Buy fuel”.');

    const bad = await s.request('POST', '/api/voice/tasks/update', { action: 'explode', id }, auth);
    expect(bad.status).toBe(400);
    expect(bad.json.say).toMatch(/Actions:/);
  });
});
