import { liveLists, modeLists, type Task } from '@frog/shared';
import { fileTask } from '../data/actions';
import { useData } from '../data/store';
import { useTaskDetail } from '../lib/hooks';

/**
 * One row per task with one-tap list buttons (the focus lists), "Other…" for
 * any list, and, when triaging an existing list, "Keep" to leave it there.
 */
export function TriageRows({
  tasks,
  keepIn,
  onHandled,
}: {
  tasks: Task[];
  keepIn?: string;
  /** Called after any button (backlog review hides handled rows, including Keep). */
  onHandled?: (id: string) => void;
}) {
  const lists = useData((s) => s.lists);
  const { openTask } = useTaskDetail();
  const all = liveLists(lists);
  // One-tap buttons: the focus lists, or (before any list is a focus list) the
  // first six lists; everything else is under "Other…".
  const focus = modeLists(lists);
  const quick = (focus.length > 0 ? focus : all).filter((l) => l.id !== keepIn).slice(0, 6);
  const file = (id: string, listId: string) => {
    if (listId !== keepIn) fileTask(id, listId);
    onHandled?.(id);
  };
  if (tasks.length === 0) return <p className="triage__empty">Nothing to file.</p>;
  return (
    <ul className="triage">
      {tasks.map((t) => (
        <li key={t.id} className="triage__row">
          <button className="triage__title" onClick={() => openTask(t.id)}>
            {t.title || 'Untitled'}
          </button>
          <div className="triage__buttons" role="group" aria-label={`File ${t.title}`}>
            {keepIn && (
              <button className="triage__btn triage__btn--keep" onClick={() => file(t.id, keepIn)}>
                Keep
              </button>
            )}
            {quick.map((l) => (
              <button key={l.id} className="triage__btn" onClick={() => file(t.id, l.id)}>
                {l.name}
              </button>
            ))}
            <label className="triage__btn triage__other">
              Other…
              <select
                aria-label={`Another list for ${t.title}`}
                value=""
                onChange={(e) => e.target.value && file(t.id, e.target.value)}
              >
                <option value="">Choose a list</option>
                {all
                  .filter((l) => l.id !== keepIn)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </li>
      ))}
    </ul>
  );
}
