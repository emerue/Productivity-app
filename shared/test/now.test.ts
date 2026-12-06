import { describe, expect, it } from 'vitest';
import {
  activeBlock,
  buildToday,
  commands,
  createSeedStore,
  newList,
  newTask,
  nextUp,
  parseQuickAdd,
  placeQuickAdd,
  scheduledMode,
  slotOf,
  timeSpentMinutes,
  triageDue,
  type List,
  type Snapshot,
  type Task,
} from '../src/index.js';

const T0 = '2026-12-07T09:00:00.000Z'; // Mon 07 Dec, 10:00 in Lagos
const clock = (now = T0, today = '2026-12-07') => ({ now, today });

function snapshot(...tasks: Task[]): Snapshot & { listIds: Record<string, string> } {
  const s = createSeedStore('2026-12-01T00:00:00.000Z');
  const listIds = Object.fromEntries(Object.values(s.lists).map((l) => [l.name, l.id]));
  return {
    lists: s.lists,
    tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
    days: {},
    focusSessions: {},
    settings: s.settings,
    listIds,
  };
}
/** Unstarred by default, like a task from the capture bar. */
const task = (title: string, listId: string, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title, listId, important: false }, '2026-12-01T00:00:00.000Z'),
  ...extra,
});

/** Applies a command's edit to a snapshot (like the client store does). */
function apply(s: Snapshot, edit: commands.StoreEdit): Snapshot {
  const next = { ...s, tasks: { ...s.tasks }, focusSessions: { ...s.focusSessions } };
  for (const t of edit.tasks ?? []) next.tasks[t.id] = t;
  for (const f of edit.focusSessions ?? []) next.focusSessions[f.id] = f;
  if (edit.settings) next.settings = edit.settings;
  return next;
}

describe('timer', () => {
  it('runs one at a time: starting another logs the first, then finishing completes', () => {
    let s: Snapshot = snapshot();
    const id = Object.keys(s.lists)[0]!;
    const a = task('A', id, { estimateMinutes: 30 });
    const b = task('B', id);
    s = { ...s, tasks: { [a.id]: a, [b.id]: b } };

    s = apply(s, commands.startTimer(s, clock(), a.id)!.edit);
    expect(s.settings.timer).toMatchObject({ taskId: a.id, estimateMinutes: 30 });

    // 10 min on A, then switch to B: A's 10 minutes are logged.
    const r = commands.startTimer(s, clock('2026-12-07T09:10:00.000Z'), b.id)!;
    expect(r.edit.focusSessions).toHaveLength(1);
    expect(r.edit.focusSessions![0]).toMatchObject({
      taskId: a.id,
      actualMinutes: 10,
      plannedMinutes: 30,
    });
    s = apply(s, r.edit);
    expect(s.settings.timer!.taskId).toBe(b.id);

    // Pause 5 min, resume, run 5 more, Done: 5 + 5... = elapsed excluding the pause.
    s = apply(s, commands.pauseTimer(s, clock('2026-12-07T09:15:00.000Z'))!.edit);
    s = apply(s, commands.resumeTimer(s, clock('2026-12-07T09:20:00.000Z'))!.edit);
    const done = commands.stopTimer(s, clock('2026-12-07T09:25:00.000Z'), true)!;
    expect(done.minutes).toBe(10);
    s = apply(s, done.edit);
    expect(s.settings.timer).toBeNull();
    expect(s.tasks[b.id]!.status).toBe('done');
    expect(timeSpentMinutes(a.id, s.focusSessions)).toBe(10);
    expect(timeSpentMinutes(b.id, s.focusSessions)).toBe(10);
  });

  it('starting the paused task resumes it; time spent includes the running timer', () => {
    let s: Snapshot = snapshot();
    const a = task('A', Object.keys(s.lists)[0]!);
    s = { ...s, tasks: { [a.id]: a } };
    s = apply(s, commands.startTimer(s, clock(), a.id)!.edit);
    s = apply(s, commands.pauseTimer(s, clock('2026-12-07T09:05:00.000Z'))!.edit);
    s = apply(s, commands.startTimer(s, clock('2026-12-07T09:10:00.000Z'), a.id)!.edit);
    expect(s.settings.timer!.pausedAt).toBeNull();
    expect(
      timeSpentMinutes(
        a.id,
        s.focusSessions,
        s.settings.timer,
        Date.parse('2026-12-07T09:12:00.000Z'),
      ),
    ).toBe(7);
  });
});

describe('modes and schedules', () => {
  const lists = (schedule: List['schedule']) => {
    const l = { ...newList('Acecore', 0, T0), focus: true, schedule };
    return { [l.id]: l };
  };
  const tz = { timezone: 'Africa/Lagos' };
  const weekdays = [1, 2, 3, 4, 5];

  it('finds the block running now (Lagos time)', () => {
    const ls = lists({ days: weekdays, start: '20:00', end: '21:00' });
    expect(activeBlock(ls, new Date('2026-12-07T19:30:00Z'), tz)).toMatchObject({ start: '20:00' }); // 20:30 Mon
    expect(activeBlock(ls, new Date('2026-12-07T20:00:00Z'), tz)).toBeNull(); // 21:00, ended
    expect(activeBlock(ls, new Date('2026-12-05T19:30:00Z'), tz)).toBeNull(); // Saturday
  });

  it('handles a block past midnight', () => {
    const ls = lists({ days: [5], start: '23:00', end: '01:00' }); // Fri night
    expect(activeBlock(ls, new Date('2026-12-04T22:30:00Z'), tz)).not.toBeNull(); // Fri 23:30
    const sat = activeBlock(ls, new Date('2026-12-05T23:30:00Z'), tz); // Sun 00:30: no Sat block
    expect(sat).toBeNull();
    expect(activeBlock(ls, new Date('2026-12-04T23:30:00Z'), tz)!.key).toContain(
      '2026-12-04T23:00',
    ); // Sat 00:30
  });

  it('switches the mode once per block; a manual switch then holds', () => {
    const ls = lists({ days: weekdays, start: '20:00', end: '21:00' });
    const id = Object.keys(ls)[0]!;
    const at = new Date('2026-12-07T19:05:00Z');
    const first = scheduledMode({ mode: null, modeBlock: null, ...tz }, ls, at)!;
    expect(first).toEqual({ mode: id, modeBlock: `${id}@2026-12-07T20:00` });
    // The user switched to All lists during the block: no switch back.
    expect(scheduledMode({ mode: null, modeBlock: first.modeBlock, ...tz }, ls, at)).toBeNull();
  });
});

describe('Today', () => {
  it('groups dated tasks, filters by mode, and offers undated ones to pull in', () => {
    const s = snapshot();
    const heirs = s.listIds['Heirs']!;
    const personal = s.listIds['Personal']!;
    const tasks = [
      task('Overdue', heirs, { due: '2026-12-05' }),
      task('Anytime', heirs, { due: '2026-12-07' }),
      task('Star anytime', heirs, { due: '2026-12-07', important: true }),
      task('Standup', heirs, { due: '2026-12-07', dueTime: '09:30' }),
      task('Lunch call', heirs, { due: '2026-12-07', dueTime: '13:00' }),
      task('Review', heirs, { due: '2026-12-07', dueTime: '20:00' }),
      task('Tomorrow', heirs, { due: '2026-12-08' }),
      task('Done today', heirs, { due: '2026-12-07', status: 'done', completedAt: T0 }),
      task('Old undated', heirs),
      task('Starred undated', heirs, { important: true }),
      task('New undated', heirs, { createdAt: '2026-12-07T08:00:00.000Z' }),
      task('Other list', personal, { due: '2026-12-07' }),
      task('Unfiled', heirs, { due: '2026-12-07', triage: true }),
    ];
    const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
    const titles = (ts: Task[]) => ts.map((t) => t.title);
    const v = buildToday(byId, '2026-12-07', s.lists[heirs]!, { urgencyWindowDays: 2, nowIso: T0 });
    expect(titles(v.overdue)).toEqual(['Overdue']);
    expect(titles(v.anytime)).toEqual(['Star anytime', 'Anytime']);
    expect(titles(v.morning)).toEqual(['Standup']);
    expect(titles(v.afternoon)).toEqual(['Lunch call']);
    expect(titles(v.evening)).toEqual(['Review']);
    expect(titles(v.done)).toEqual(['Done today']);
    expect(titles(v.pullIn)).toEqual(['New undated', 'Starred undated', 'Old undated']);
    expect(v.openCount).toBe(6);
    expect(titles(nextUp(v, v.overdue[0]!.id))).toEqual(['Star anytime', 'Anytime', 'Standup']);

    const all = buildToday(byId, '2026-12-07', null, { urgencyWindowDays: 2, nowIso: T0 });
    expect(titles(all.anytime)).toContain('Other list');
    expect(titles(all.anytime)).toContain('Unfiled'); // All lists shows unfiled tasks too
  });

  it('slots by time of day', () => {
    expect(slotOf('11:59')).toBe('morning');
    expect(slotOf('12:00')).toBe('afternoon');
    expect(slotOf('17:00')).toBe('evening');
  });
});

describe('capture placement', () => {
  const s = snapshot();
  const parse = (text: string) =>
    parseQuickAdd(text, { lists: Object.values(s.lists), today: '2026-12-07' });

  it('goes to the mode list by default', () => {
    const p = placeQuickAdd(parse('Ship it'), { listId: s.listIds['Heirs'] }, s, '2026-12-07');
    expect(p).toMatchObject({ listId: s.listIds['Heirs'], triage: false });
  });

  it('in All lists with no #list, goes to triage, not the default list', () => {
    const p = placeQuickAdd(parse('Ship it'), { triage: true }, s, '2026-12-07');
    expect(p.triage).toBe(true);
    const r = commands.createFromQuickAdd(s, clock(), parse('Ship it'), { triage: true })!;
    expect(r.task.triage).toBe(true);
    expect(r.listName).toBe('triage');
  });

  it('#list always wins, even in All lists', () => {
    const p = placeQuickAdd(parse('Ship it #heirs'), { triage: true }, s, '2026-12-07');
    expect(p).toMatchObject({ listId: s.listIds['Heirs'], triage: false });
  });

  it('saves time and estimate; filing clears triage', () => {
    let snap: Snapshot = s;
    const r = commands.createFromQuickAdd(snap, clock(), parse('Review 3pm ~30m'), {
      triage: true,
    })!;
    expect(r.task).toMatchObject({ due: '2026-12-07', dueTime: '15:00', estimateMinutes: 30 });
    snap = apply(snap, r.edit);
    const filed = commands.fileTask(snap, clock(), r.task.id, s.listIds['Heirs']!)!;
    expect(filed.edit.tasks![0]).toMatchObject({ listId: s.listIds['Heirs'], triage: false });
  });

  it('clearing the date clears the time', () => {
    const t = task('x', s.listIds['Heirs']!, { due: '2026-12-07', dueTime: '15:00' });
    const r = commands.update({ ...s, tasks: { [t.id]: t } }, clock(), t.id, { due: null })!;
    expect(r.edit.tasks![0]).toMatchObject({ due: null, dueTime: null });
  });
});

describe('triage timing', () => {
  const settings = {
    timezone: 'Africa/Lagos',
    dayStartHour: 4,
    triageTime: '21:00',
    triageSeen: null,
  };
  it('shows from 21:00 Lagos, once a day, only when something waits', () => {
    expect(triageDue(settings, '2026-12-07', 2, new Date('2026-12-07T19:59:00Z'))).toBe(false); // 20:59
    expect(triageDue(settings, '2026-12-07', 2, new Date('2026-12-07T20:00:00Z'))).toBe(true); // 21:00
    expect(triageDue(settings, '2026-12-06', 2, new Date('2026-12-07T00:30:00Z'))).toBe(true); // 01:30, still "today"
    expect(
      triageDue(
        { ...settings, triageSeen: '2026-12-07' },
        '2026-12-07',
        2,
        new Date('2026-12-07T20:30:00Z'),
      ),
    ).toBe(false);
    expect(triageDue(settings, '2026-12-07', 0, new Date('2026-12-07T20:30:00Z'))).toBe(false);
  });
});
