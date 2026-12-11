import {
  addDays,
  commands,
  diffDays,
  liveLists,
  logicalDate,
  parseBareDate,
  parseDueToken,
  parseQuickAdd,
  parseTime,
  weekdayOf,
  type DateStr,
  type List,
  type Store,
  type Task,
} from '@frog/shared';

/**
 * Voice: adding and updating tasks from a Siri Shortcut (watch or phone).
 * Pure functions of the store; the routes commit the edits. Every answer
 * carries `say`, one short sentence the Shortcut speaks or shows.
 */

type Edit = commands.StoreEdit;
export type VoiceOutcome = { ok: true; say: string; edit: Edit | null; task?: Task } | VoiceError;
export interface VoiceError {
  ok: false;
  status: number;
  say: string;
  choices?: string[];
}

export const VOICE_ACTIONS = [
  'done',
  'reopen',
  'star',
  'unstar',
  'today',
  'tomorrow',
  'date',
  'rename',
  'list',
  'start',
] as const;
export type VoiceAction = (typeof VOICE_ACTIONS)[number];

const fail = (status: number, say: string, choices?: string[]): VoiceError => ({
  ok: false,
  status,
  say,
  ...(choices ? { choices } : {}),
});

export function clockAt(store: Store, now: Date): commands.Clock {
  return { today: logicalDate(now, store.settings), now: now.toISOString() };
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MONTH_SHORT = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** "today", "tomorrow", "Friday", "on 12 Jan", plus " at 3pm". */
export function describeDue(due: DateStr | null, time: string | null | undefined, today: DateStr) {
  if (!due) return '';
  const d = diffDays(due, today);
  let when: string;
  if (d === 0) when = 'today';
  else if (d === 1) when = 'tomorrow';
  else if (d === -1) when = 'yesterday';
  else if (d > 1 && d < 7) when = WEEKDAY_NAMES[weekdayOf(due)]!;
  else when = `on ${Number(due.slice(8, 10))} ${MONTH_SHORT[Number(due.slice(5, 7)) - 1]}`;
  if (time) {
    const [h, m] = time.split(':').map(Number) as [number, number];
    const h12 = h % 12 || 12;
    when += ` at ${h12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
  }
  return when;
}

const CONNECTORS = new Set(['at', 'on', 'by', 'due', 'for', 'next', 'this']);
const LIST_LEADS = new Set(['in', 'to', 'into', 'on', 'for', 'under']);

const isWhen = (w: string, today: DateStr) =>
  parseTime(w) !== null || parseBareDate(w, today) !== null;

/**
 * Turns dictation into quick-add input: "3 PM" / "3:30 p.m." → "3pm",
 * "at"/"on"/"next" before a date or time dropped, trailing full stop gone.
 * A trailing "in <list name>" (optionally "list"), possibly followed by the
 * date or time, files the task into that list.
 */
export function normaliseSpoken(
  text: string,
  lists: List[],
  today: DateStr,
): { input: string; listId: string | null } {
  const s = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(
      /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/gi,
      (_m, h: string, min, ap: string) => {
        return `${h}${min ? `:${min}` : ''}${ap.toLowerCase()}m`;
      },
    )
    .replace(/\b(\d{1,2}) o'?clock\b/gi, '$1:00');
  let words = s.split(' ').filter(Boolean);

  // Peel the date/time tail, look for "in <list>" just before it.
  let cut = words.length;
  while (cut > 0) {
    const w = words[cut - 1]!.toLowerCase();
    if (isWhen(w, today) || (CONNECTORS.has(w) && cut < words.length)) cut--;
    else break;
  }
  let listId: string | null = null;
  const head = words.slice(0, cut);
  const live = liveLists(Object.fromEntries(lists.map((l) => [l.id, l]))).sort(
    (a, b) => b.name.length - a.name.length,
  );
  const lowerHead = head.map((w) => w.toLowerCase().replace(/[.,]+$/, ''));
  for (const list of live) {
    const nameWords = list.name.toLowerCase().split(/\s+/);
    for (const withList of [true, false]) {
      const tail = withList ? [...nameWords, 'list'] : nameWords;
      let start = lowerHead.length - tail.length;
      if (start < 1 || tail.some((w, i) => lowerHead[start + i] !== w)) continue;
      if (lowerHead[start - 1] === 'the') start--;
      if (start < 1 || !LIST_LEADS.has(lowerHead[start - 1]!)) continue;
      if (start - 1 === 0) continue; // nothing left for the title
      listId = list.id;
      words = [...head.slice(0, start - 1), ...words.slice(cut)];
      break;
    }
    if (listId) break;
  }

  // Drop connectors that only introduce a date or time.
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    if (CONNECTORS.has(w.toLowerCase()) && next && isWhen(next, today) && out.length > 0) continue;
    out.push(w);
  }
  return { input: out.join(' '), listId };
}

export function addTask(store: Store, text: string, now: Date): VoiceOutcome {
  const raw = text.trim();
  if (!raw) return fail(400, 'Say what the task is.');
  if (raw.length > 500) return fail(400, 'That is too long for one task.');
  const c = clockAt(store, now);
  const { input, listId } = normaliseSpoken(raw, Object.values(store.lists), c.today);
  const parsed = parseQuickAdd(input, { lists: Object.values(store.lists), today: c.today });
  if (!parsed.title.trim()) return fail(400, 'Say what the task is, not only when.');
  const r = commands.createFromQuickAdd(store, c, parsed, { listId, triage: true });
  if (!r) return fail(400, 'Say what the task is.');
  const due = describeDue(r.task.due, r.task.dueTime, c.today);
  return {
    ok: true,
    edit: r.edit,
    task: r.task,
    say: `Added “${r.task.title}” to ${r.listName}${due ? `, ${due}` : ''}.`,
  };
}

// ---------------------------------------------------------------------------
// Finding a task by what was said

const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function score(title: string, q: string): number {
  const t = clean(title);
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  const words = t.split(' ');
  const qWords = q.split(' ');
  if (qWords.every((qw) => words.some((w) => w.startsWith(qw)))) return 60;
  return 0;
}

/** The task "said" refers to, or an error naming up to five candidates. */
export function findTask(
  store: Store,
  said: string,
  today: DateStr,
  status: 'open' | 'done',
): Task | VoiceError {
  const q = clean(said.replace(/[.!?]+$/, ''));
  if (!q) return fail(400, 'Say which task.');
  const ranked = Object.values(store.tasks)
    .filter((t) => !t.deleted && t.status === status)
    .map((t) => ({ t, s: score(t.title, q) }))
    .filter((x) => x.s > 0)
    .sort(
      (a, b) =>
        b.s - a.s ||
        Number(dueBy(b.t, today)) - Number(dueBy(a.t, today)) ||
        Number(b.t.important) - Number(a.t.important) ||
        b.t.updatedAt.localeCompare(a.t.updatedAt),
    );
  if (ranked.length === 0) {
    return fail(404, `No ${status === 'done' ? 'finished' : 'open'} task matches “${said}”.`);
  }
  const top = ranked.filter((x) => x.s === ranked[0]!.s);
  if (top.length === 1) return top[0]!.t;
  // Several equally good: one due by today wins, otherwise ask.
  const due = top.filter((x) => dueBy(x.t, today));
  if (due.length === 1) return due[0]!.t;
  const choices = top.slice(0, 5).map((x) => x.t.title);
  return fail(409, `Which one? ${choices.map((c) => `“${c}”`).join(', ')}.`, choices);
}

const dueBy = (t: Task, today: DateStr) => !!t.due && t.due <= today;

function matchList(store: Store, name: string): List | null {
  const q = clean(name).replace(/ list$/, '');
  const live = liveLists(store.lists);
  return (
    live.find((l) => clean(l.name) === q) ?? live.find((l) => clean(l.name).startsWith(q)) ?? null
  );
}

/** "friday", "next friday 3pm", "12 jan", "3pm" (today). */
export function parseSpokenWhen(
  value: string,
  today: DateStr,
): { due: DateStr; time: string | null } | null {
  const { input } = normaliseSpoken(value, [], today);
  let due: DateStr | null = null;
  let time: string | null = null;
  const words = input.toLowerCase().split(' ').filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    // "12 jan" / "jan 12"
    const pair = `${w}${words[i + 1] ?? ''}`;
    const swapped = `${words[i + 1] ?? ''}${w}`;
    const t = parseTime(w);
    if (t) time = t;
    else if (parseBareDate(w, today)) due = parseBareDate(w, today);
    else if (/^\d{1,2}$/.test(w) && parseDueToken(pair, today)) {
      due = parseDueToken(pair, today);
      i++;
    } else if (/^\d{1,2}$/.test(words[i + 1] ?? '') && parseDueToken(swapped, today)) {
      due = parseDueToken(swapped, today);
      i++;
    } else if (!CONNECTORS.has(w)) return null;
  }
  if (!due && !time) return null;
  return { due: due ?? today, time };
}

// ---------------------------------------------------------------------------
// Updates

export function applyAction(
  store: Store,
  task: Task,
  action: VoiceAction,
  value: string,
  now: Date,
): VoiceOutcome {
  const c = clockAt(store, now);
  const name = `“${task.title}”`;
  const ok = (say: string, edit: Edit | null): VoiceOutcome => ({ ok: true, say, edit, task });

  switch (action) {
    case 'done': {
      const r = commands.complete(store, c, task.id);
      if (!r) return ok(`${name} is already done.`, null);
      const next = r.next ? ` Next one ${describeDue(r.next.due, r.next.dueTime, c.today)}.` : '';
      return ok(`Done: ${name}.${next}`, r.edit);
    }
    case 'reopen': {
      const r = commands.reopen(store, c, task.id);
      return r ? ok(`Reopened ${name}.`, r.edit) : ok(`${name} is already open.`, null);
    }
    case 'star':
    case 'unstar': {
      const want = action === 'star';
      if (task.important === want)
        return ok(`${name} is already ${want ? '' : 'un'}starred.`, null);
      return ok(
        `${want ? 'Starred' : 'Unstarred'} ${name}.`,
        commands.toggleStar(store, c, task.id)!.edit,
      );
    }
    case 'today':
    case 'tomorrow':
    case 'date': {
      let due: DateStr = action === 'today' ? c.today : addDays(c.today, 1);
      let time: string | null = null;
      if (action === 'date' || value.trim()) {
        const when = parseSpokenWhen(value, c.today);
        if (!when) {
          return fail(400, value.trim() ? `I didn't get the date “${value}”.` : 'Say which day.');
        }
        if (action === 'date') due = when.due;
        time = when.time;
      }
      const patch = time ? { due, dueTime: time } : { due };
      const r = commands.update(store, c, task.id, patch)!;
      const when = describeDue(due, time ?? task.dueTime, c.today).replace(/^on /, '');
      return ok(`Moved ${name} to ${when}.`, r.edit);
    }
    case 'rename': {
      const title = value.trim().replace(/[.!?]+$/, '');
      if (!title) return fail(400, 'Say the new name.');
      if (title.length > 500) return fail(400, 'That name is too long.');
      const r = commands.update(store, c, task.id, { title })!;
      return ok(`Renamed to “${title}”.`, r.edit);
    }
    case 'list': {
      const list = value.trim() ? matchList(store, value) : null;
      if (!list) {
        const names = liveLists(store.lists).map((l) => l.name);
        return fail(404, `No list called “${value}”. Lists: ${names.join(', ')}.`, names);
      }
      if (task.listId === list.id && !task.triage)
        return ok(`${name} is already in ${list.name}.`, null);
      const r = commands.update(store, c, task.id, { listId: list.id })!;
      return ok(`Moved ${name} to ${list.name}.`, r.edit);
    }
    case 'start': {
      const r = commands.startTimer(store, c, task.id);
      return r ? ok(`Timer started on ${name}.`, r.edit) : ok(`${name} is already running.`, null);
    }
  }
}

// ---------------------------------------------------------------------------
// Lists for "Choose from List" on the watch

export const VOICE_VIEWS = ['today', 'starred', 'triage', 'recent'] as const;
export type VoiceView = (typeof VOICE_VIEWS)[number];
const MAX_ITEMS = 25;

/**
 * Open tasks for a view, labelled for a watch picker. `items` maps each
 * (unique) label to the task id, which is what Shortcuts' Choose from List
 * on a dictionary needs.
 */
export function viewTasks(store: Store, view: VoiceView, now: Date) {
  const today = clockAt(store, now).today;
  const open = Object.values(store.tasks).filter((t) => !t.deleted && t.status === 'open');
  const timer = store.settings.timer?.taskId;
  let picked: Task[];
  switch (view) {
    case 'today':
      picked = open
        .filter((t) => dueBy(t, today) || t.id === timer)
        .sort(
          (a, b) =>
            Number(b.id === timer) - Number(a.id === timer) ||
            (a.due ?? '').localeCompare(b.due ?? '') ||
            (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') ||
            Number(b.important) - Number(a.important),
        );
      break;
    case 'starred':
      picked = open.filter((t) => t.important).sort(byRecent);
      break;
    case 'triage':
      picked = open.filter((t) => t.triage).sort(byRecent);
      break;
    case 'recent':
      picked = [...open].sort(byRecent);
      break;
  }
  picked = picked.slice(0, MAX_ITEMS);

  const items: Record<string, string> = {};
  const titles: string[] = [];
  for (const t of picked) {
    let label = t.title;
    if (t.due && t.due < today) label += ' (overdue)';
    if (t.id === timer) label = `▶ ${label}`;
    let n = 2;
    const base = label;
    while (items[label]) label = `${base} (${n++})`;
    items[label] = t.id;
    titles.push(label);
  }
  const count = titles.length;
  const what = { today: 'for today', starred: 'starred', triage: 'in triage', recent: 'open' }[
    view
  ];
  const say = count === 0 ? `Nothing ${what}.` : `${count} task${count === 1 ? '' : 's'} ${what}.`;
  return { ok: true as const, say, count, items, titles };
}

const byRecent = (a: Task, b: Task) => b.updatedAt.localeCompare(a.updatedAt);
