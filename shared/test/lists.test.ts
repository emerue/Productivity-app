import { describe, expect, it } from 'vitest';
import {
  commands,
  createSeedStore,
  daysLeft,
  groupLists,
  listProgress,
  liveLists,
  newList,
  newTask,
  type List,
  type Store,
  type Task,
} from '../src/index.js';

const NOW = '2026-12-06T10:00:00.000Z';
const clock = { today: '2026-12-06', now: NOW };
const settings = { timezone: 'Africa/Lagos', dayStartHour: 4 };

function storeWith(...lists: List[]): Store {
  const s = createSeedStore(NOW);
  return { ...s, lists: Object.fromEntries(lists.map((l) => [l.id, l])) };
}
const list = (name: string, order: number, extra: Partial<List> = {}): List => ({
  ...newList(name, order, NOW),
  ...extra,
});
const done = (listId: string, completedAt: string, extra: Partial<Task> = {}): Task => ({
  ...newTask({ title: 'x', listId }, NOW),
  status: 'done',
  completedAt,
  ...extra,
});

describe('display order', () => {
  it('puts focus lists first in their order, then the rest', () => {
    const a = list('Siren', 0);
    const b = list('Acecore', 1, { focus: true });
    const c = list('Heirs', 2, { focus: true });
    const d = list('Personal', 3);
    const lists = storeWith(a, b, c, d).lists;
    expect(liveLists(lists).map((l) => l.name)).toEqual(['Acecore', 'Heirs', 'Siren', 'Personal']);
    const g = groupLists(lists);
    expect(g.focus.map((l) => l.name)).toEqual(['Acecore', 'Heirs']);
    expect(g.other.map((l) => l.name)).toEqual(['Siren', 'Personal']);
  });
});

describe('daysLeft', () => {
  it('counts whole days to the period end', () => {
    expect(daysLeft({ periodEnd: '2026-12-31' }, '2026-12-06')).toBe(25);
    expect(daysLeft({ periodEnd: '2026-12-06' }, '2026-12-06')).toBe(0);
    expect(daysLeft({ periodEnd: '2026-12-01' }, '2026-12-06')).toBe(-5);
    expect(daysLeft({ periodEnd: null }, '2026-12-06')).toBeNull();
  });
});

describe('listProgress', () => {
  const l = list('Acecore', 0, { periodStart: '2026-12-01', periodEnd: '2026-12-31' });
  it('counts open tasks and completions inside the period', () => {
    const tasks = [
      { ...newTask({ title: 'open', listId: l.id }, NOW) },
      done(l.id, '2026-12-02T09:00:00.000Z'),
      done(l.id, '2026-11-30T09:00:00.000Z'), // before the start
      done(l.id, '2027-01-02T09:00:00.000Z'), // after the end
      done('l_other', '2026-12-02T09:00:00.000Z'), // another list
    ];
    expect(listProgress(l, Object.fromEntries(tasks.map((t) => [t.id, t])), settings)).toEqual({
      open: 1,
      doneThisPeriod: 1,
    });
  });

  it('uses the logical day: 01:30 Lagos on 1 Dec still belongs to 30 Nov', () => {
    const early = done(l.id, '2026-12-01T00:30:00.000Z'); // 01:30 WAT, before 04:00
    expect(listProgress(l, { [early.id]: early }, settings).doneThisPeriod).toBe(0);
  });

  it('keeps archived completions, drops user deletes', () => {
    const start = list('Long', 0, { periodStart: '2026-01-01' });
    const archived = done(start.id, '2026-03-01T09:00:00.000Z', {
      deleted: true,
      deletedAt: '2026-06-10T03:10:00.000Z',
    });
    const removed = done(start.id, '2026-03-01T09:00:00.000Z', {
      deleted: true,
      deletedAt: '2026-03-02T09:00:00.000Z',
    });
    const tasks = { [archived.id]: archived, [removed.id]: removed };
    expect(listProgress(start, tasks, settings).doneThisPeriod).toBe(1);
  });

  it('has no "done this period" without a period start', () => {
    expect(listProgress(list('Plain', 0), {}, settings).doneThisPeriod).toBeNull();
  });
});

describe('updateListDetails', () => {
  it('turning focus on starts the period today', () => {
    const l = list('Acecore', 0);
    const r = commands.updateListDetails(storeWith(l), clock, l.id, {
      focus: true,
      goal: '  Ship the MVP  ',
    })!;
    expect(r.edit.lists![0]).toMatchObject({
      focus: true,
      goal: 'Ship the MVP',
      periodStart: '2026-12-06',
      updatedAt: NOW,
    });
  });

  it('keeps an existing or given start, clears empty text, ignores no-ops', () => {
    const l = list('Acecore', 0, { periodStart: '2026-11-01', goal: 'Old', why: 'Because' });
    const s = storeWith(l);
    const r = commands.updateListDetails(s, clock, l.id, { focus: true, why: '   ' })!;
    expect(r.edit.lists![0]).toMatchObject({ periodStart: '2026-11-01', why: null, goal: 'Old' });
    expect(commands.updateListDetails(s, clock, l.id, { goal: 'Old' })).toBeNull();
  });
});

describe('reorderFocusLists', () => {
  it('puts focus lists in the new order and rewrites only what moved', () => {
    const a = list('A', 0, { focus: true });
    const b = list('B', 1, { focus: true });
    const c = list('C', 2);
    const s = storeWith(a, b, c);
    const r = commands.reorderFocusLists(s, clock, [b.id, a.id])!;
    const changed = Object.fromEntries(r.edit.lists!.map((l) => [l.name, l.order]));
    expect(changed).toEqual({ B: 0, A: 1 });
    expect(commands.reorderFocusLists(s, clock, [a.id, b.id])).toBeNull();
  });
});
