import { z } from 'zod';
import { SCHEMA_VERSION } from './constants.js';

const isoDateTime = z.string().datetime({ offset: true });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm');
const prefixedId = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9_-]{4,64}$`), `Expected ${prefix}_ id`);

export const TaskId = prefixedId('t');
export const SubtaskId = prefixedId('s');
export const ListId = prefixedId('l');
export const FocusSessionId = prefixedId('f');
export const HistoryId = prefixedId('h');

const rev = z.number().int().nonnegative();

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const ListSchema = z.object({
  id: ListId,
  name: z.string().trim().min(1).max(80),
  order: z.number().finite(),
  // Focus lists (all optional, so older stores and clients stay valid).
  /** Shown first, in `order`, and as a strip on My Day. */
  focus: z.boolean().optional(),
  goal: z.string().trim().max(120).nullable().optional(),
  why: z.string().trim().max(160).nullable().optional(),
  /** "Done this period" counts from here; set when focus is turned on. */
  periodStart: dateStr.nullable().optional(),
  periodEnd: dateStr.nullable().optional(),
  /** Mode block: on these weekdays (0 = Sun) from start to end, this list becomes the mode. */
  schedule: z
    .object({
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      start: timeStr,
      end: timeStr,
    })
    .nullable()
    .optional(),
  updatedAt: isoDateTime,
  rev,
  deleted: z.boolean().optional(),
  deletedAt: isoDateTime.optional(),
  restore: z.boolean().optional(),
});

export const HISTORY_EVENT_TYPES = [
  'created',
  'completed',
  'reopened',
  'postponed',
  'addedToMyDay',
  'madeFrog',
  'movedQuadrant',
  'archived',
] as const;

export const HistoryEventSchema = z.object({
  id: HistoryId,
  type: z.enum(HISTORY_EVENT_TYPES),
  at: isoDateTime,
  data: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const SubtaskSchema = z.object({
  id: SubtaskId,
  title: z.string().max(1000),
  done: z.boolean(),
  doneAt: isoDateTime.nullable(),
  order: z.number().finite(),
  updatedAt: isoDateTime,
  deleted: z.boolean().optional(),
  deletedAt: isoDateTime.optional(),
});

export const REPEAT_UNITS = ['day', 'week', 'month', 'year'] as const;

/** A repeating series: every `every` units from `anchor`; weeks can pick weekdays (0 = Sun). */
export const RepeatSchema = z.object({
  unit: z.enum(REPEAT_UNITS),
  every: z.number().int().min(1).max(365),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
  anchor: dateStr,
});

export const TaskSchema = z.object({
  id: TaskId,
  title: z.string().max(1000),
  listId: ListId,
  important: z.boolean(),
  urgentFlag: z.boolean(),
  due: dateStr.nullable(),
  waitingOn: z.string().max(200).nullable(),
  followUp: dateStr.nullable(),
  notes: z.string().max(200_000),
  notesUpdatedAt: isoDateTime,
  subtasks: z.array(SubtaskSchema).max(500),
  status: z.enum(['open', 'done', 'archived']),
  createdAt: isoDateTime,
  completedAt: isoDateTime.nullable(),
  updatedAt: isoDateTime,
  rev,
  history: z.array(HistoryEventSchema).max(1000),
  /** Optional so stores written before repeats existed still validate. */
  repeat: RepeatSchema.nullable().optional(),
  /** Time of day on the due date; groups Today into morning/afternoon/evening. */
  dueTime: timeStr.nullable().optional(),
  estimateMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  /** Explicitly dropped in Plan: only these are ever auto-archived. */
  dropped: z.boolean().optional(),
  /** Captured without a list in "All lists": waits for the daily triage. */
  triage: z.boolean().optional(),
  deleted: z.boolean().optional(),
  deletedAt: isoDateTime.optional(),
  restore: z.boolean().optional(),
});

export const DaySchema = z.object({
  date: dateStr,
  frog: TaskId.nullable(),
  myDay: z.array(TaskId).max(200),
  planned: z.boolean(),
  plannedAt: isoDateTime.nullable(),
  updatedAt: isoDateTime,
  rev,
});

export const FocusSessionSchema = z.object({
  id: FocusSessionId,
  taskId: TaskId,
  start: isoDateTime,
  /** The estimate when the session started; 0 = none (count-up timer). */
  plannedMinutes: z.number().min(0).max(1440),
  actualMinutes: z.number().min(0).max(1440),
  completed: z.boolean(),
  rev,
});

/** The one running timer, shared by every device. */
export const TimerSchema = z.object({
  taskId: TaskId,
  startedAt: isoDateTime,
  pausedAt: isoDateTime.nullable(),
  pausedMs: z.number().min(0),
  estimateMinutes: z.number().int().min(1).max(1440).nullable(),
});

export const SettingsSchema = z.object({
  planTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm'),
  dayStartHour: z.number().int().min(0).max(12),
  timezone: z.string().refine(isValidTimeZone, 'Unknown timezone'),
  timerPresets: z.array(z.number().int().min(1).max(240)).min(1).max(4),
  urgencyWindowDays: z.number().int().min(0).max(60),
  dropArchiveDays: z.number().int().min(1).max(365),
  defaultListId: ListId,
  wakeLock: z.boolean(),
  sounds: z.boolean(),
  theme: z.enum(['system', 'light', 'dark']),
  /** Current mode: a list id, or null for All lists. */
  mode: ListId.nullable().optional(),
  /** The last schedule block that switched the mode (so a manual switch holds until the next). */
  modeBlock: z.string().max(80).nullable().optional(),
  timer: TimerSchema.nullable().optional(),
  /** When the daily triage shows (default 21:00), and the last day it was shown. */
  triageTime: timeStr.optional(),
  triageSeen: dateStr.nullable().optional(),
  /** Push notification types (all on by default) and quiet hours (default 22:30–07:00). */
  notify: z
    .object({
      blockStart: z.boolean(),
      idle: z.boolean(),
      due: z.boolean(),
      overrun: z.boolean(),
    })
    .optional(),
  quietStart: timeStr.optional(),
  quietEnd: timeStr.optional(),
  /** Voice input fixes: heard → written ("ace core" → "Acecore"). See voicewords.ts. */
  voiceWords: z
    .array(z.object({ from: z.string().min(1).max(60), to: z.string().min(1).max(100) }))
    .max(200)
    .optional(),
  updatedAt: isoDateTime,
  rev,
});

/** One device's web push subscription (server-only; never synced to devices). */
export const PushSubscriptionSchema = z
  .object({
    endpoint: z.string().url(),
    keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }).optional(),
    /** "iPhone", "Chrome on Mac"… shown in Settings. */
    device: z.string().max(80).optional(),
    createdAt: isoDateTime.optional(),
  })
  .passthrough();

export const StoreSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    epoch: z.string().min(1).max(64),
    rev,
    lists: z.record(ListSchema),
    tasks: z.record(TaskSchema),
    days: z.record(DaySchema),
    focusSessions: z.record(FocusSessionSchema),
    settings: SettingsSchema,
    pushSubscriptions: z.array(PushSubscriptionSchema),
  })
  .superRefine((store, ctx) => {
    const checkKeys = (name: string, rec: Record<string, { id?: string; date?: string }>) => {
      for (const [key, value] of Object.entries(rec)) {
        const own = value.id ?? value.date;
        if (own !== key) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [name, key],
            message: 'Key does not match id',
          });
        }
      }
    };
    checkKeys('lists', store.lists);
    checkKeys('tasks', store.tasks);
    checkKeys('days', store.days);
    checkKeys('focusSessions', store.focusSessions);
    const liveLists = Object.values(store.lists).filter((l) => !l.deleted);
    if (liveLists.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lists'],
        message: 'At least one list is required',
      });
    }
  });

export const ChangesSchema = z.object({
  lists: z.array(ListSchema).default([]),
  tasks: z.array(TaskSchema).default([]),
  days: z.array(DaySchema).default([]),
  focusSessions: z.array(FocusSessionSchema).default([]),
  settings: SettingsSchema.optional(),
});

export const SyncRequestSchema = z.object({
  sinceRev: rev,
  epoch: z.string().optional(),
  changes: ChangesSchema,
});

export type List = z.infer<typeof ListSchema>;
export type HistoryEventType = (typeof HISTORY_EVENT_TYPES)[number];
export type HistoryEvent = z.infer<typeof HistoryEventSchema>;
export type Subtask = z.infer<typeof SubtaskSchema>;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];
export type Repeat = z.infer<typeof RepeatSchema>;
export type Task = z.infer<typeof TaskSchema>;
export type Day = z.infer<typeof DaySchema>;
export type FocusSession = z.infer<typeof FocusSessionSchema>;
export type Timer = z.infer<typeof TimerSchema>;
export type PushSubscriptionRecord = z.infer<typeof PushSubscriptionSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
export type Store = z.infer<typeof StoreSchema>;
export type Changes = z.infer<typeof ChangesSchema>;
export type ChangesInput = z.input<typeof ChangesSchema>;
export type SyncRequest = z.infer<typeof SyncRequestSchema>;

export interface SyncResponse {
  rev: number;
  epoch: string;
  changes: Changes;
}
