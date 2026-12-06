import {
  activeBlock,
  buildToday,
  DEFAULT_NOTIFY,
  DUE_SUMMARY_TIME,
  IDLE_NUDGE_MINUTES,
  isOpen,
  localParts,
  logicalDate,
  nextUp,
  timerElapsedMs,
  type Store,
} from '@frog/shared';

/**
 * Which notifications are due this minute. Pure: the scheduler calls it every
 * minute and sends what comes back. Every push has a `key`, sent once; windows
 * (not exact minutes) keep a missed minute or a restart from firing late.
 */

export type PushType = 'blockStart' | 'idle' | 'due' | 'overrun';

export interface Push {
  key: string;
  type: PushType;
  title: string;
  body: string;
  /** Where a tap opens. */
  url: string;
  /** A task the "Start" action starts (Android/desktop; iPhone has no action buttons). */
  startTaskId?: string;
}

export interface PushState {
  /** Keys already sent → when. */
  sent: Record<string, string>;
  /** Last time the shared timer started, paused, resumed or stopped. */
  lastTimerActivity: string | null;
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function localMinute(now: Date, timezone: string): number {
  const { hour, minute } = localParts(now, timezone);
  return hour * 60 + minute;
}

/** Quiet hours (default 22:30–07:00 in the user's timezone); a window may cross midnight. */
export function inQuietHours(store: Pick<Store, 'settings'>, now: Date): boolean {
  const s = store.settings;
  const start = minutesOf(s.quietStart ?? '22:30');
  const end = minutesOf(s.quietEnd ?? '07:00');
  const at = localMinute(now, s.timezone);
  if (start === end) return false;
  return start < end ? at >= start && at < end : at >= start || at < end;
}

/** Minutes since `hhmm` today (wrapping past midnight), in the user's timezone. */
function sinceTime(hhmm: string, now: Date, timezone: string): number {
  return (localMinute(now, timezone) - minutesOf(hhmm) + 1440) % 1440;
}

export function pushesDue(store: Store, now: Date, state: PushState): Push[] {
  if (inQuietHours(store, now)) return [];
  const s = store.settings;
  const on = { ...DEFAULT_NOTIFY, ...s.notify };
  const today = logicalDate(now, s);
  const out: Push[] = [];
  const add = (p: Push) => {
    if (!state.sent[p.key]) out.push(p);
  };
  const timer = s.timer ?? null;
  const running = !!timer && !timer.pausedAt && !!store.tasks[timer.taskId];
  const ctx = { urgencyWindowDays: s.urgencyWindowDays, nowIso: now.toISOString() };

  // Mode block: start prompt, then idle nudges.
  const block = activeBlock(store.lists, now, s);
  if (block) {
    const list = store.lists[block.listId]!;
    const top = nextUp(buildToday(store.tasks, today, list, ctx), null, 1)[0];
    const since = sinceTime(block.start, now, s.timezone);
    if (on.blockStart && since < 5) {
      add({
        key: `block:${block.key}`,
        type: 'blockStart',
        title: `${list.name} time`,
        body: top ? `Start ${top.title}?` : `Nothing lined up in ${list.name}. Open Today.`,
        url: top ? '/now' : '/today',
        startTaskId: top?.id,
      });
    }
    const quietSince = state.lastTimerActivity
      ? (now.getTime() - Date.parse(state.lastTimerActivity)) / 60_000
      : Infinity;
    if (on.idle && !running && since >= IDLE_NUDGE_MINUTES && quietSince >= IDLE_NUDGE_MINUTES) {
      // At most one nudge per half hour of the block.
      add({
        key: `idle:${block.key}:${Math.floor(since / 30)}`,
        type: 'idle',
        title: `No timer running in ${list.name}`,
        body: top ? `Start ${top.title}?` : 'Pick something from Today.',
        url: top ? '/now' : '/today',
        startTaskId: top?.id,
      });
    }
  }

  // Due: at a task's time, and a morning summary.
  if (on.due) {
    for (const t of Object.values(store.tasks)) {
      if (!isOpen(t) || t.due !== today || !t.dueTime) continue;
      const since = sinceTime(t.dueTime, now, s.timezone);
      if (since < 10) {
        add({
          key: `due:${t.id}:${today}:${t.dueTime}`,
          type: 'due',
          title: `Due now: ${t.title}`,
          body: store.lists[t.listId]?.name ?? '',
          url: '/today',
          startTaskId: t.id,
        });
      }
    }
    if (sinceTime(DUE_SUMMARY_TIME, now, s.timezone) < 30) {
      const all = buildToday(store.tasks, today, null, ctx);
      const dueToday =
        all.anytime.length + all.morning.length + all.afternoon.length + all.evening.length;
      const overdue = all.overdue.length;
      if (dueToday + overdue > 0) {
        const parts = [
          dueToday ? `${dueToday} due today` : null,
          overdue ? `${overdue} overdue` : null,
        ].filter(Boolean);
        add({
          key: `summary:${today}`,
          type: 'due',
          title: parts.join(', '),
          body: [...all.overdue, ...all.anytime, ...all.morning]
            .slice(0, 3)
            .map((t) => t.title)
            .join(' · '),
          url: '/today',
        });
      }
    }
  }

  // Timer at twice its estimate.
  if (on.overrun && running && timer!.estimateMinutes) {
    const elapsedMin = timerElapsedMs(timer!, now.getTime()) / 60_000;
    if (elapsedMin >= 2 * timer!.estimateMinutes) {
      const task = store.tasks[timer!.taskId]!;
      add({
        key: `overrun:${timer!.taskId}:${timer!.startedAt}`,
        type: 'overrun',
        title: `${task.title} is at twice its estimate`,
        body: `${Math.round(elapsedMin)} min on a ~${timer!.estimateMinutes} min task. Done, or keep going?`,
        url: '/now',
      });
    }
  }
  return out;
}
