import {
  isValidDateStr,
  liveLists,
  parseQuickAdd,
  removeToken,
  repeatShort,
  type QuickAddToken,
} from '@frog/shared';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { matchPath, useLocation, useSearchParams } from 'react-router-dom';
import { createFromQuickAdd, type QuickAddDefaults } from '../data/actions';
import { useData } from '../data/store';
import { useModeList } from '../lib/daily';
import { formatDateLong, useToday } from '../lib/time';
import { SendIcon } from './Icons';

function chipLabel(t: QuickAddToken, today: string): string {
  switch (t.kind) {
    case 'urgent':
      return 'Urgent';
    case 'notImportant':
      return 'Not important';
    case 'important':
      return '★ Starred';
    case 'list':
      return t.name;
    case 'newList':
      return `New list: ${t.name}`;
    case 'due':
      return formatDateLong(t.date, today);
    case 'time':
      return t.time;
    case 'estimate':
      return `~${t.minutes}m`;
    case 'myDay':
      return 'Today';
    case 'waiting':
      return `Waiting on ${t.name}`;
    case 'repeat':
      return `Repeats ${repeatShort(t.rule).toLowerCase()}`;
  }
}

/**
 * Where a task goes when the text doesn't say: the list on screen, else the
 * mode's list, else (mode "All lists") triage. The Agenda's day sets its date.
 */
function useCaptureDefaults(): QuickAddDefaults & { label: string } {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const today = useToday();
  const lists = useData((s) => s.lists);
  const mode = useModeList();
  const listMatch = matchPath('/lists/:listId', pathname);
  const onScreen = listMatch?.params.listId ? lists[listMatch.params.listId] : undefined;
  const due =
    pathname === '/agenda' && params.get('view') !== 'week'
      ? ((d) => (d && isValidDateStr(d) ? d : today))(params.get('date'))
      : null;
  if (onScreen && !onScreen.deleted) return { listId: onScreen.id, due, label: onScreen.name };
  if (mode) return { listId: mode.id, due, label: mode.name };
  return { triage: true, due, label: 'Triage' };
}

/** Submits a form the way Enter would (requestSubmit is missing before iOS 16). */
function submitForm(form: HTMLFormElement | null): void {
  if (!form) return;
  if (typeof form.requestSubmit === 'function') form.requestSubmit();
  else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

/**
 * The capture bar: always at the bottom, like a chat box. Type and send. The
 * pill shows (and changes) where the task goes; chips show what was read from
 * the text. Focus stays in the input for the next task.
 */
export function CaptureBar() {
  const [text, setText] = useState('');
  const [literal, setLiteral] = useState<Set<string>>(() => new Set());
  const [pick, setPick] = useState<string | null>(null);
  const lists = useData((s) => s.lists);
  const today = useToday();
  const defaults = useCaptureDefaults();
  const barRef = useRef<HTMLDivElement>(null);

  // A different screen or mode resets a one-off list pick.
  useEffect(() => setPick(null), [defaults.listId, defaults.triage]);

  const parsed = useMemo(
    () => parseQuickAdd(text, { lists: Object.values(lists), today, literal }),
    [text, lists, today, literal],
  );
  const picked = pick ? lists[pick] : undefined;
  const listToken = parsed.tokens.find((t) => t.kind === 'list' || t.kind === 'newList');
  const destination = listToken
    ? listToken.name
    : picked && !picked.deleted
      ? picked.name
      : defaults.label;

  // iOS leaves fixed elements behind the keyboard: lift the bar by its height.
  useEffect(() => {
    const vv = window.visualViewport;
    const bar = barRef.current;
    if (!vv || !bar) return;
    const update = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      bar.style.setProperty('--kb', `${kb}px`);
      bar.toggleAttribute('data-raised', kb > 40);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const target =
      picked && !picked.deleted
        ? { listId: picked.id, due: defaults.due }
        : { listId: defaults.listId, triage: defaults.triage, due: defaults.due };
    if (createFromQuickAdd(parsed, target)) {
      setText('');
      setLiteral(new Set());
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      // On a desktop IME, Enter while composing confirms the word, not the task.
      // Phone keyboards compose every word, so there the return key always adds.
      const touch = window.matchMedia('(pointer: coarse)').matches;
      if (e.nativeEvent.isComposing && !touch) return;
      e.preventDefault();
      submitForm(e.currentTarget.form);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  const onChip = (t: QuickAddToken) => {
    if (t.bare) setLiteral((s) => new Set(s).add(t.raw.toLowerCase()));
    else setText(removeToken(text, t));
  };

  return (
    <div className="capture" ref={barRef}>
      {parsed.tokens.length > 0 && (
        <ul className="chips capture__chips" aria-label="Read from your text">
          {parsed.tokens.map((t) => (
            <li key={`${t.start}-${t.raw}`}>
              <button
                type="button"
                className="chip"
                aria-label={t.bare ? `Keep "${t.raw}" as text` : `Remove ${chipLabel(t, today)}`}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => onChip(t)}
              >
                {chipLabel(t, today)}
                <span aria-hidden="true" className="chip__x">
                  ×
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="capture__form" onSubmit={onSubmit} noValidate>
        <label className="capture__dest" title="Where this task goes">
          <span
            className="capture__dest-text"
            data-triage={(!listToken && !picked && defaults.triage) || undefined}
          >
            {destination}
          </span>
          <select
            className="capture__dest-select"
            aria-label="List for the new task"
            value={picked?.id ?? defaults.listId ?? ''}
            disabled={!!listToken}
            onChange={(e) => setPick(e.target.value || null)}
          >
            {defaults.triage && <option value="">Triage</option>}
            {liveLists(lists).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="visually-hidden" htmlFor="quick-add-input">
          Add a task
        </label>
        <input
          id="quick-add-input"
          className="capture__input"
          placeholder="Add a task… #list fri 3pm ~30m *"
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="send"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button
          type="submit"
          className="icon-btn capture__send"
          aria-label="Add task"
          disabled={!parsed.title.trim()}
          // Keep the keyboard up on iOS between tasks.
          onPointerDown={(e) => e.preventDefault()}
        >
          <SendIcon />
        </button>
      </form>
    </div>
  );
}
