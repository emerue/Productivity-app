import { COMPLETED_ARCHIVE_DAYS } from './constants.js';
import { diffDays, logicalDate, type DateStr } from './dates.js';
import type { List, Settings, Task } from './schema.js';

type Lists = Record<string, List>;

const byOrder = (a: List, b: List) => a.order - b.order || a.name.localeCompare(b.name);

/** Lists that aren't deleted, in display order: focus lists first, then the rest. */
export function liveLists(lists: Lists): List[] {
  const live = Object.values(lists).filter((l) => !l.deleted);
  return [
    ...live.filter((l) => l.focus).sort(byOrder),
    ...live.filter((l) => !l.focus).sort(byOrder),
  ];
}

/** The display order split in two: focus lists (your order) and the others. */
export function groupLists(lists: Lists): { focus: List[]; other: List[] } {
  const all = liveLists(lists);
  return { focus: all.filter((l) => l.focus), other: all.filter((l) => !l.focus) };
}

/**
 * The live list a new task lands in: the first of `preferred` that is live,
 * then the first live list. `preferred` is usually [picked, screen, default].
 */
export function pickList(lists: Lists, preferred: (string | null | undefined)[]): List | undefined {
  for (const id of preferred) {
    const l = id ? lists[id] : undefined;
    if (l && !l.deleted) return l;
  }
  return liveLists(lists)[0];
}

/** `order` for a list added at the end. */
export function nextListOrder(lists: Lists): number {
  return (
    Math.max(
      -1,
      ...Object.values(lists)
        .filter((l) => !l.deleted)
        .map((l) => l.order),
    ) + 1
  );
}

/** Whole days from `today` to the period end (negative once it has passed), or null. */
export function daysLeft(list: Pick<List, 'periodEnd'>, today: DateStr): number | null {
  return list.periodEnd ? diffDays(list.periodEnd, today) : null;
}

export interface ListProgress {
  open: number;
  /** Tasks completed between periodStart and periodEnd (inclusive); null without a start. */
  doneThisPeriod: number | null;
}

/**
 * Counts for a list. A completion counts on its logical day in the user's
 * timezone. Tasks the 90-day archive tombstoned still count as done.
 */
export function listProgress(
  list: List,
  tasks: Record<string, Task>,
  settings: Pick<Settings, 'timezone' | 'dayStartHour'>,
): ListProgress {
  let open = 0;
  let done = 0;
  for (const t of Object.values(tasks)) {
    if (t.listId !== list.id) continue;
    if (!t.deleted && t.status === 'open') open++;
    if (!list.periodStart || t.status !== 'done' || !t.completedAt) continue;
    if (t.deleted && !archivedCompletion(t)) continue;
    const day = logicalDate(new Date(t.completedAt), settings);
    if (day >= list.periodStart && (!list.periodEnd || day <= list.periodEnd)) done++;
  }
  return { open, doneThisPeriod: list.periodStart ? done : null };
}

const ARCHIVE_MS = COMPLETED_ARCHIVE_DAYS * 86_400_000;

/** A tombstone made by the 90-day completed-task archive, not a user delete. */
export function archivedCompletion(t: Task): boolean {
  if (!t.deleted || t.status !== 'done' || !t.completedAt) return false;
  return Date.parse(t.deletedAt ?? t.updatedAt) - Date.parse(t.completedAt) >= ARCHIVE_MS;
}
