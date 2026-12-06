import {
  COMPLETED_ARCHIVE_DAYS,
  isInDay,
  logicalDate,
  QUADRANT_LABEL,
  quadrantOf,
  type Store,
  type Task,
} from '@frog/shared';

/** Columns of the "Tasks" sheet, in order. The Apps Script writes them by name. */
export const TASK_COLUMNS = [
  'task_id',
  'title',
  'tags',
  'status',
  'due_date',
  'created_at',
  'completed_at',
  'updated_at',
  'deleted',
  'quadrant',
  'important',
  'in_my_day',
] as const;

export type TaskRow = Record<(typeof TASK_COLUMNS)[number], string | boolean | null>;

const DAY_MS = 86_400_000;

/**
 * The nightly job moves tasks completed over 90 days ago to the yearly archive
 * and tombstones them in the live store. The sheet keeps them as completed
 * history, so such a tombstone is not reported as deleted.
 */
export function isArchivedCompletion(task: Task): boolean {
  if (!task.deleted || task.status !== 'done' || !task.completedAt) return false;
  const deletedAt = Date.parse(task.deletedAt ?? task.updatedAt);
  return deletedAt - Date.parse(task.completedAt) >= COMPLETED_ARCHIVE_DAYS * DAY_MS;
}

/** One task as a sheet row. `tags` is the task's list name (Frog has one list per task). */
export function taskRow(task: Task, store: Store, now: Date = new Date()): TaskRow {
  const today = logicalDate(now, store.settings);
  const archived = isArchivedCompletion(task);
  const deleted = !!task.deleted && !archived;
  const quadrant = quadrantOf(task, {
    today,
    urgencyWindowDays: store.settings.urgencyWindowDays,
  });
  return {
    task_id: task.id,
    title: task.title,
    tags: store.lists[task.listId]?.name ?? '',
    status: task.status,
    due_date: task.due,
    created_at: task.createdAt,
    completed_at: task.completedAt,
    updated_at: task.updatedAt,
    deleted,
    quadrant: QUADRANT_LABEL[quadrant],
    important: task.important,
    in_my_day: !deleted && task.status === 'open' && isInDay(store.days[today], task.id),
  };
}
