import type { List } from '@frog/shared';
import { useState } from 'react';
import { updateListDetails } from '../data/actions';
import { useToday } from '../lib/time';
import { Modal } from './Modal';

const WEEK = [
  { day: 1, short: 'M', name: 'Monday' },
  { day: 2, short: 'T', name: 'Tuesday' },
  { day: 3, short: 'W', name: 'Wednesday' },
  { day: 4, short: 'T', name: 'Thursday' },
  { day: 5, short: 'F', name: 'Friday' },
  { day: 6, short: 'S', name: 'Saturday' },
  { day: 0, short: 'S', name: 'Sunday' },
];

/** List settings: name, focus, goal, why, the focus period and the mode schedule. Saves on Save. */
export function ListSettings({ list, onClose }: { list: List; onClose: () => void }) {
  const today = useToday();
  const [name, setName] = useState(list.name);
  const [focus, setFocus] = useState(!!list.focus);
  const [goal, setGoal] = useState(list.goal ?? '');
  const [why, setWhy] = useState(list.why ?? '');
  const [start, setStart] = useState(list.periodStart ?? '');
  const [end, setEnd] = useState(list.periodEnd ?? '');
  const [days, setDays] = useState<number[]>(list.schedule?.days ?? []);
  const [blockStart, setBlockStart] = useState(list.schedule?.start ?? '20:00');
  const [blockEnd, setBlockEnd] = useState(list.schedule?.end ?? '21:00');
  const endBeforeStart = !!start && !!end && end < start;

  const toggleFocus = () => {
    const next = !focus;
    setFocus(next);
    // Starting focus starts the period today, unless one is already set.
    if (next && !start) setStart(today);
  };

  const save = () => {
    updateListDetails(list.id, {
      name,
      focus,
      goal,
      why,
      periodStart: start || null,
      periodEnd: end || null,
      // No days = no schedule.
      schedule: days.length ? { days, start: blockStart, end: blockEnd } : null,
    });
    onClose();
  };

  return (
    <Modal label={`Settings for ${list.name}`} onClose={onClose}>
      <form
        className="list-settings"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !endBeforeStart) save();
        }}
      >
        <h2 className="modal-title">List settings</h2>

        <label className="list-settings__field">
          <span>Name</span>
          <input
            className="field"
            value={name}
            maxLength={80}
            required
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div className="list-settings__focus">
          <span id="focus-label">
            <strong>Focus list</strong>
            <span className="list-settings__hint">Shown first, and on My Day.</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={focus}
            aria-labelledby="focus-label"
            className="switch"
            onClick={toggleFocus}
          >
            <span className="switch__thumb" />
          </button>
        </div>

        <label className="list-settings__field">
          <span>Goal</span>
          <input
            className="field"
            value={goal}
            maxLength={120}
            placeholder="What this list should achieve"
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>
        <label className="list-settings__field">
          <span>Why</span>
          <input
            className="field"
            value={why}
            maxLength={160}
            placeholder="Why it matters"
            onChange={(e) => setWhy(e.target.value)}
          />
        </label>

        <div className="list-settings__dates">
          <label className="list-settings__field">
            <span>Period start</span>
            <input
              className="field num"
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="list-settings__field">
            <span>Period end</span>
            <input
              className="field num"
              type="date"
              value={end}
              min={start || undefined}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        <fieldset className="list-settings__schedule">
          <legend>
            <strong>Mode schedule</strong>
            <span className="list-settings__hint">
              In these hours this list becomes the mode. Leave the days empty for none.
            </span>
          </legend>
          <div className="repeat__days" role="group" aria-label="Days">
            {WEEK.map((w) => {
              const on = days.includes(w.day);
              return (
                <button
                  key={w.day}
                  type="button"
                  className="repeat__day"
                  aria-pressed={on}
                  aria-label={w.name}
                  onClick={() =>
                    setDays(on ? days.filter((d) => d !== w.day) : [...days, w.day].sort())
                  }
                >
                  {w.short}
                </button>
              );
            })}
          </div>
          {days.length > 0 && (
            <div className="list-settings__dates">
              <label className="list-settings__field">
                <span>From</span>
                <input
                  className="field num"
                  type="time"
                  value={blockStart}
                  onChange={(e) => e.target.value && setBlockStart(e.target.value)}
                />
              </label>
              <label className="list-settings__field">
                <span>To</span>
                <input
                  className="field num"
                  type="time"
                  value={blockEnd}
                  onChange={(e) => e.target.value && setBlockEnd(e.target.value)}
                />
              </label>
            </div>
          )}
        </fieldset>
        {endBeforeStart && (
          <p className="list-settings__error" role="alert">
            The period ends before it starts.
          </p>
        )}

        <div className="dialog__actions modal-actions">
          <button type="button" className="btn btn--text" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--ink" disabled={!name.trim() || endBeforeStart}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
