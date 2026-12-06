import {
  archivedCompletion,
  isInDay,
  listProgress,
  liveLists,
  timeSpentMinutes,
  logicalDate,
  QUADRANT_LABEL,
  quadrantOf,
  type List,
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
  // Added with the daily redesign; at the end so existing sheets keep their columns.
  'time_spent_minutes',
  'estimate_minutes',
  'due_time',
] as const;

export type TaskRow = Record<(typeof TASK_COLUMNS)[number], string | number | boolean | null>;

/**
 * The nightly job moves tasks completed over 90 days ago to the yearly archive
 * and tombstones them in the live store. The sheet keeps them as completed
 * history, so such a tombstone is not reported as deleted.
 */
export const isArchivedCompletion = archivedCompletion;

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
    // Unfiled tasks wait in triage; their list is only a placeholder.
    tags: task.triage ? 'Triage' : (store.lists[task.listId]?.name ?? ''),
    status: task.status,
    due_date: task.due,
    created_at: task.createdAt,
    completed_at: task.completedAt,
    updated_at: task.updatedAt,
    deleted,
    quadrant: QUADRANT_LABEL[quadrant],
    important: task.important,
    in_my_day: !deleted && task.status === 'open' && isInDay(store.days[today], task.id),
    time_spent_minutes: timeSpentMinutes(task.id, store.focusSessions),
    estimate_minutes: task.estimateMinutes ?? null,
    due_time: task.dueTime ?? null,
  };
}

/** Columns of the "Lists" sheet, in order. */
export const LIST_COLUMNS = [
  'list_id',
  'name',
  'focus',
  'goal',
  'why',
  'period_end',
  'open_tasks',
  'done_this_period',
  'deleted',
  'order',
] as const;

export type ListRow = Record<(typeof LIST_COLUMNS)[number], string | number | boolean | null>;

/**
 * One list as a sheet row. `order` is its 1-based place in Frog's display
 * order (focus lists first), blank once deleted; `done_this_period` is blank
 * without a period start.
 */
export function listRow(list: List, store: Store): ListRow {
  const position = liveLists(store.lists).findIndex((l) => l.id === list.id);
  const progress = listProgress(list, store.tasks, store.settings);
  return {
    list_id: list.id,
    name: list.name,
    focus: !!list.focus,
    goal: list.goal ?? null,
    why: list.why ?? null,
    period_end: list.periodEnd ?? null,
    open_tasks: progress.open,
    done_this_period: progress.doneThisPeriod,
    deleted: !!list.deleted,
    order: list.deleted || position < 0 ? null : position + 1,
  };
}
