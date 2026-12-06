import { localParts, type DateStr } from './dates.js';
import { liveLists } from './lists.js';
import type { FocusSession, List, Settings, Task, Timer } from './schema.js';
import { rankTasks } from './suggestions.js';
import { isOpen } from './tasks.js';

/**
 * The daily screens (Now, Today) and what drives them: the one shared timer,
 * the current mode (a list, or all lists) and its schedule, and the triage of
 * unfiled tasks. Pure functions; edits go through `commands`.
 */

type Tasks = Record<string, Task>;
type Lists = Record<string, List>;

// ---------------------------------------------------------------------------
// Timer

export function newTimer(task: Pick<Task, 'id' | 'estimateMinutes'>, now: string): Timer {
  return {
    taskId: task.id,
    startedAt: now,
    pausedAt: null,
    pausedMs: 0,
    estimateMinutes: task.estimateMinutes ?? null,
  };
}

/** Milliseconds the timer has run, excluding pauses. */
export function timerElapsedMs(t: Timer, nowMs: number): number {
  const end = t.pausedAt ? Date.parse(t.pausedAt) : nowMs;
  return Math.max(0, end - Date.parse(t.startedAt) - t.pausedMs);
}

export function pausedTimer(t: Timer, now: string): Timer {
  return t.pausedAt ? t : { ...t, pausedAt: now };
}

export function resumedTimer(t: Timer, now: string): Timer {
  if (!t.pausedAt) return t;
  return {
    ...t,
    pausedMs: t.pausedMs + (Date.parse(now) - Date.parse(t.pausedAt)),
    pausedAt: null,
  };
}

/** The session a stopped timer leaves behind (minutes to one decimal). */
export function timerSession(
  t: Timer,
  now: string,
  completed: boolean,
  id: string,
): Omit<FocusSession, 'rev'> {
  return {
    id,
    taskId: t.taskId,
    start: t.startedAt,
    plannedMinutes: t.estimateMinutes ?? 0,
    actualMinutes: Math.min(
      1440,
      Math.round((timerElapsedMs(t, Date.parse(now)) / 60_000) * 10) / 10,
    ),
    completed,
  };
}

/** Minutes spent on a task: its logged sessions, plus the running timer if it's this task. */
export function timeSpentMinutes(
  taskId: string,
  sessions: Record<string, FocusSession>,
  timer?: Timer | null,
  nowMs?: number,
): number {
  let minutes = 0;
  for (const s of Object.values(sessions)) if (s.taskId === taskId) minutes += s.actualMinutes;
  if (timer && timer.taskId === taskId && nowMs !== undefined) {
    minutes += timerElapsedMs(timer, nowMs) / 60_000;
  }
  return Math.round(minutes * 10) / 10;
}

// ---------------------------------------------------------------------------
// Modes

/** The mode's list, if the mode names a live list; null means "All lists". */
export function modeList(settings: Pick<Settings, 'mode'>, lists: Lists): List | null {
  const l = settings.mode ? lists[settings.mode] : undefined;
  return l && !l.deleted ? l : null;
}

/** Lists offered as modes: the focus lists, in their order. */
export function modeLists(lists: Lists): List[] {
  return liveLists(lists).filter((l) => l.focus);
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export interface ActiveBlock {
  listId: string;
  /** Identifies this occurrence, e.g. `l_x@2026-12-07T20:00`, so it switches the mode once. */
  key: string;
  start: string;
  end: string;
}

/**
 * The scheduled block running now, in the user's timezone. A block whose end
 * is before its start runs past midnight. When blocks overlap, the focus
 * order decides.
 */
export function activeBlock(
  lists: Lists,
  now: Date,
  settings: Pick<Settings, 'timezone'>,
): ActiveBlock | null {
  const { date, hour, minute } = localParts(now, settings.timezone);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const at = hour * 60 + minute;
  for (const l of liveLists(lists)) {
    const sch = l.schedule;
    if (!sch) continue;
    const start = minutesOf(sch.start);
    const end = minutesOf(sch.end);
    const overnight = end <= start;
    const inToday = sch.days.includes(weekday) && at >= start && (overnight || at < end);
    const prevDay = (weekday + 6) % 7;
    const inYesterdays = overnight && sch.days.includes(prevDay) && at < end;
    if (!inToday && !inYesterdays) continue;
    const startDate = inToday
      ? date
      : new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    return {
      listId: l.id,
      key: `${l.id}@${startDate}T${sch.start}`,
      start: sch.start,
      end: sch.end,
    };
  }
  return null;
}

/**
 * The mode a schedule asks for now, or null to leave it. A block switches the
 * mode once when it starts; a manual switch then holds until the next block.
 */
export function scheduledMode(
  settings: Pick<Settings, 'mode' | 'modeBlock' | 'timezone'>,
  lists: Lists,
  now: Date,
): { mode: string; modeBlock: string } | null {
  const block = activeBlock(lists, now, settings);
  if (!block || block.key === settings.modeBlock) return null;
  return { mode: block.listId, modeBlock: block.key };
}

// ---------------------------------------------------------------------------
// Today

export type Slot = 'morning' | 'afternoon' | 'evening';

export function slotOf(time: string): Slot {
  const m = minutesOf(time);
  return m < 12 * 60 ? 'morning' : m < 17 * 60 ? 'afternoon' : 'evening';
}

export interface TodayView {
  overdue: Task[];
  anytime: Task[];
  morning: Task[];
  afternoon: Task[];
  evening: Task[];
  /** Done today (dated today), for the collapsed list at the end. */
  done: Task[];
  /** Undated open tasks to bring in: recently added first, then starred, then by score. */
  pullIn: Task[];
  /** Open tasks dated today or earlier. */
  openCount: number;
}

function inMode(t: Task, list: List | null): boolean {
  return list ? t.listId === list.id && !t.triage : true;
}

const byTime = (a: Task, b: Task) => (a.dueTime ?? '').localeCompare(b.dueTime ?? '');
const starredFirst = (a: Task, b: Task) => Number(b.important) - Number(a.important);

/**
 * Today = dated today (or overdue), grouped by time of day; tasks without a
 * time are "anytime". Filtered by the mode's list (null = all lists).
 */
export function buildToday(
  tasks: Tasks,
  today: DateStr,
  list: List | null,
  opts: { urgencyWindowDays: number; nowIso: string; pullInSize?: number },
): TodayView {
  const view: TodayView = {
    overdue: [],
    anytime: [],
    morning: [],
    afternoon: [],
    evening: [],
    done: [],
    pullIn: [],
    openCount: 0,
  };
  const ranked = rankTasks(Object.values(tasks), {
    target: today,
    settings: { urgencyWindowDays: opts.urgencyWindowDays },
  });
  const rank = new Map(ranked.map((t, i) => [t.id, i]));
  const byRank = (a: Task, b: Task) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
  const undated: Task[] = [];
  for (const t of Object.values(tasks)) {
    if (t.deleted || t.status === 'archived' || !inMode(t, list)) continue;
    if (t.status === 'done') {
      if (t.due === today) view.done.push(t);
      continue;
    }
    if (!t.due) {
      undated.push(t);
      continue;
    }
    if (t.due < today) view.overdue.push(t);
    else if (t.due === today) {
      if (t.dueTime) view[slotOf(t.dueTime)].push(t);
      else view.anytime.push(t);
    }
  }
  view.overdue.sort((a, b) => a.due!.localeCompare(b.due!) || starredFirst(a, b) || byRank(a, b));
  view.anytime.sort((a, b) => starredFirst(a, b) || byRank(a, b));
  for (const slot of ['morning', 'afternoon', 'evening'] as const) view[slot].sort(byTime);
  view.openCount =
    view.overdue.length +
    view.anytime.length +
    view.morning.length +
    view.afternoon.length +
    view.evening.length;

  const dayAgo = Date.parse(opts.nowIso) - 86_400_000;
  const recent = (t: Task) => Date.parse(t.createdAt) >= dayAgo;
  view.pullIn = undated
    .sort(
      (a, b) =>
        Number(recent(b)) - Number(recent(a)) ||
        (recent(a) && recent(b) ? b.createdAt.localeCompare(a.createdAt) : 0) ||
        starredFirst(a, b) ||
        byRank(a, b),
    )
    .slice(0, opts.pullInSize ?? 8);
  view.done.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  return view;
}

/**
 * What to work on next, in the mode: Today's open tasks in order (overdue,
 * anytime, then by time), then the pull-in suggestions. Excludes `skip`.
 */
export function nextUp(view: TodayView, skip?: string | null, count = 3): Task[] {
  const order = [
    ...view.overdue,
    ...view.anytime,
    ...view.morning,
    ...view.afternoon,
    ...view.evening,
    ...view.pullIn,
  ];
  return order.filter((t) => t.id !== skip && isOpen(t)).slice(0, count);
}

// ---------------------------------------------------------------------------
// Triage

/** Open tasks waiting to be filed. */
export function triageTasks(tasks: Tasks): Task[] {
  return Object.values(tasks)
    .filter((t) => isOpen(t) && t.triage)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Show the triage once a day, from `triageTime` (default 21:00), while anything waits. */
export function triageDue(
  settings: Pick<Settings, 'triageTime' | 'triageSeen' | 'timezone' | 'dayStartHour'>,
  today: DateStr,
  waiting: number,
  now: Date,
): boolean {
  if (waiting === 0 || settings.triageSeen === today) return false;
  const { hour, minute } = localParts(now, settings.timezone);
  const at = hour * 60 + minute;
  // Before the day boundary (e.g. 01:00) the logical day is still "today": still due.
  const sinceStart = (at - settings.dayStartHour * 60 + 1440) % 1440;
  const triageAt =
    (minutesOf(settings.triageTime ?? '21:00') - settings.dayStartHour * 60 + 1440) % 1440;
  return sinceStart >= triageAt;
}
