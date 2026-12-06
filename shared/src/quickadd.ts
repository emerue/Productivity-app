import { addDays, diffDays, makeDateStr, weekdayOf, type DateStr } from './dates.js';
import { presetRule, type RepeatRule } from './repeat.js';
import type { List } from './schema.js';

/** `bare`: recognised from a plain word (e.g. "fri"); tapping its chip keeps it as text. */
export type QuickAddToken = { raw: string; start: number; end: number; bare?: boolean } & (
  | { kind: 'urgent' }
  | { kind: 'notImportant' }
  | { kind: 'important' }
  | { kind: 'list'; listId: string; name: string }
  | { kind: 'newList'; name: string }
  | { kind: 'due'; date: DateStr }
  | { kind: 'myDay' }
  | { kind: 'waiting'; name: string }
  | { kind: 'repeat'; rule: RepeatRule }
  | { kind: 'time'; time: string }
  | { kind: 'estimate'; minutes: number }
);

export interface QuickAddResult {
  title: string;
  important: boolean;
  urgentFlag: boolean;
  due: DateStr | null;
  /** Existing list matched by `@name`, or null (use default, or create `newListName`). */
  listId: string | null;
  newListName: string | null;
  addToMyDay: boolean;
  waitingOn: string | null;
  /** From `*daily`, `*weekly`, `*2w`…; anchored to the due date (or today) when created. */
  repeat: RepeatRule | null;
  /** "HH:mm" from `3pm` / `15:30`; a time without a date means today. */
  dueTime: string | null;
  estimateMinutes: number | null;
  tokens: QuickAddToken[];
}

export interface QuickAddContext {
  lists: Iterable<List>;
  today: DateStr;
  /** Plain words (lower case) the user asked to keep as text by tapping their chip. */
  literal?: ReadonlySet<string>;
}

const WEEKDAY_SHORT: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  tues: 2,
  wed: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  fri: 5,
  sat: 6,
};

/**
 * A plain word that reads as a date: today, tomorrow, a weekday (full or short),
 * `12oct`, `12/10`, `2026-10-12`. "tom" is left alone (it's also a name).
 */
export function parseBareDate(word: string, today: DateStr): DateStr | null {
  const w = word.toLowerCase().replace(/[.,!?]+$/, '');
  if (w === 'today' || w === 'tonight') return today;
  if (w === 'tomorrow' || w === 'tmrw') return addDays(today, 1);
  const short = WEEKDAY_SHORT[w];
  const full = WEEKDAYS.indexOf(w);
  const wd = short ?? (full >= 0 ? full : -1);
  if (wd >= 0) return addDays(today, (wd - weekdayOf(today) + 7) % 7 || 7);
  if (/^\d/.test(w)) return parseDueToken(w, today);
  return null;
}

/** `3pm`, `3:30pm`, `12am`, `15:30`, `9:05` → "HH:mm"; anything else null. */
export function parseTime(word: string): string | null {
  const w = word.toLowerCase().replace(/[.,]+$/, '');
  let m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/.exec(w);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h < 1 || h > 12 || min > 59) return null;
    const h24 = (h % 12) + (m[3] === 'pm' ? 12 : 0);
    return `${String(h24).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  m = /^(\d{1,2}):(\d{2})$/.exec(w);
  if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
    return `${m[1]!.padStart(2, '0')}:${m[2]}`;
  }
  return null;
}

/** `~30m`, `~45min`, `~1h`, `~1.5h`, `~90` (minutes) → minutes. */
export function parseEstimate(word: string): number | null {
  const m = /^~(\d+(?:\.\d+)?)(m|min|mins|h|hr|hrs)?$/.exec(word.toLowerCase());
  if (!m) return null;
  const n = Number(m[1]);
  const minutes = Math.round(m[2]?.startsWith('h') ? n * 60 : n);
  return minutes >= 1 && minutes <= 1440 ? minutes : null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** `word` is a prefix (3+ letters) of one entry in `names`. Returns its index or -1. */
function prefixIndex(word: string, names: string[]): number {
  if (word.length < 3) return -1;
  return names.findIndex((n) => n.startsWith(word));
}

/** Of last, this and next year, the occurrence of day/month closest to today. */
function closestDayMonth(day: number, month: number, today: DateStr): DateStr | null {
  const year = Number(today.slice(0, 4));
  let best: DateStr | null = null;
  for (const y of [year - 1, year, year + 1]) {
    const d = makeDateStr(y, month, day);
    if (!d) continue;
    if (best === null || Math.abs(diffDays(d, today)) < Math.abs(diffDays(best, today))) best = d;
  }
  return best;
}

export function parseDueToken(word: string, today: DateStr): DateStr | null {
  const w = word.toLowerCase();
  if (w === 'today') return today;
  if (w === 'tom' || w === 'tomorrow') return addDays(today, 1);

  const wd = prefixIndex(w, WEEKDAYS);
  if (wd >= 0 && /^[a-z]+$/.test(w)) {
    const delta = (wd - weekdayOf(today) + 7) % 7 || 7;
    return addDays(today, delta);
  }

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w);
  if (m) return makeDateStr(Number(m[1]), Number(m[2]), Number(m[3]));

  m = /^(\d{1,2})\/(\d{1,2})$/.exec(w);
  if (m) return closestDayMonth(Number(m[1]), Number(m[2]), today);

  m = /^(\d{1,2})([a-z]{3,})$/.exec(w);
  if (m) {
    const month = prefixIndex(m[2] as string, MONTHS);
    if (month >= 0) return closestDayMonth(Number(m[1]), month + 1, today);
  }
  return null;
}

const REPEAT_WORDS = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
const REPEAT_UNIT = { d: 'day', w: 'week', m: 'month', y: 'year' } as const;

/** `daily`, `weekdays`, `weekly`, `monthly`, `yearly`, or `<n>d|w|m|y` ("2w" = every 2 weeks). */
export function parseRepeatToken(word: string, today: DateStr): RepeatRule | null {
  const w = word.toLowerCase();
  const preset = REPEAT_WORDS.find((p) => p === w);
  if (preset) {
    const rule = presetRule(preset, today);
    // Weekly takes its weekday from the due date when the task is created.
    return preset === 'weekly' ? { unit: 'week', every: 1 } : rule;
  }
  const m = /^(\d{1,3})([dwmy])$/.exec(w);
  if (!m) return null;
  const every = Number(m[1]);
  if (every < 1 || every > 365) return null;
  return { unit: REPEAT_UNIT[m[2] as keyof typeof REPEAT_UNIT], every };
}

function matchList(name: string, lists: List[]): List | null {
  const q = name.toLowerCase();
  const live = lists.filter((l) => !l.deleted).sort((a, b) => a.order - b.order);
  return (
    live.find((l) => l.name.toLowerCase() === q) ??
    live.find((l) => l.name.toLowerCase().startsWith(q)) ??
    null
  );
}

/**
 * Parses quick-add input. Tokens may appear anywhere; everything else is the title.
 * When a token repeats, the last one wins.
 */
export function parseQuickAdd(input: string, ctx: QuickAddContext): QuickAddResult {
  const lists = [...ctx.lists];
  const result: QuickAddResult = {
    title: '',
    // New tasks start unstarred; `*` or `!i` stars them.
    important: false,
    urgentFlag: false,
    due: null,
    listId: null,
    newListName: null,
    addToMyDay: false,
    waitingOn: null,
    repeat: null,
    dueTime: null,
    estimateMinutes: null,
    tokens: [],
  };
  const titleWords: string[] = [];

  for (const match of input.matchAll(/\S+/g)) {
    const raw = match[0];
    const pos = { raw, start: match.index, end: match.index + raw.length };
    const lower = raw.toLowerCase();
    let token: QuickAddToken | null = null;

    if (lower === '!u') token = { ...pos, kind: 'urgent' };
    else if (lower === '!n') token = { ...pos, kind: 'notImportant' };
    else if (lower === '!i' || raw === '*') token = { ...pos, kind: 'important' };
    else if (raw === '+') token = { ...pos, kind: 'myDay' };
    else if (raw.length > 1 && (raw.startsWith('@') || raw.startsWith('#'))) {
      const name = raw.slice(1);
      const list = matchList(name, lists);
      token = list
        ? { ...pos, kind: 'list', listId: list.id, name: list.name }
        : { ...pos, kind: 'newList', name };
    } else if (raw.length > 1 && raw.startsWith('^')) {
      const date = parseDueToken(raw.slice(1), ctx.today);
      if (date) token = { ...pos, kind: 'due', date };
    } else if (raw.length > 1 && raw.startsWith('*')) {
      const rule = parseRepeatToken(raw.slice(1), ctx.today);
      if (rule) token = { ...pos, kind: 'repeat', rule };
    } else if (raw.length > 1 && raw.startsWith('>')) {
      token = { ...pos, kind: 'waiting', name: raw.slice(1) };
    } else if (raw.startsWith('~')) {
      const minutes = parseEstimate(raw);
      if (minutes) token = { ...pos, kind: 'estimate', minutes };
    } else if (!ctx.literal?.has(lower)) {
      const time = parseTime(raw);
      const date = time ? null : parseBareDate(raw, ctx.today);
      if (time) token = { ...pos, kind: 'time', time, bare: true };
      else if (date) token = { ...pos, kind: 'due', date, bare: true };
    }

    if (!token) {
      titleWords.push(raw);
      continue;
    }
    result.tokens.push(token);
  }

  // Apply in a fixed order so `>Name` and `!u` combine predictably regardless of position.
  for (const t of result.tokens) {
    switch (t.kind) {
      case 'list':
        result.listId = t.listId;
        result.newListName = null;
        break;
      case 'newList':
        result.listId = null;
        result.newListName = t.name;
        break;
      case 'due':
        result.due = t.date;
        break;
      case 'myDay':
        result.addToMyDay = true;
        break;
      case 'waiting':
        result.waitingOn = t.name;
        break;
      case 'repeat':
        result.repeat = t.rule;
        break;
      case 'time':
        result.dueTime = t.time;
        break;
      case 'estimate':
        result.estimateMinutes = t.minutes;
        break;
      default:
        break;
    }
  }
  const has = (kind: QuickAddToken['kind']) => result.tokens.some((t) => t.kind === kind);
  if (has('waiting')) {
    result.important = false;
    result.urgentFlag = true;
  }
  if (has('important')) result.important = true;
  if (has('notImportant')) result.important = false;
  if (has('urgent')) result.urgentFlag = true;

  // A time without a date is for today.
  if (result.dueTime && !result.due) result.due = ctx.today;
  result.title = titleWords.join(' ');
  return result;
}

/** Removes one token's text from the input (for chip removal). */
export function removeToken(input: string, token: Pick<QuickAddToken, 'start' | 'end'>): string {
  return (input.slice(0, token.start) + input.slice(token.end)).replace(/\s{2,}/g, ' ').trimStart();
}
