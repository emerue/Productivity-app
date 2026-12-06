import { QUADRANT_LABEL, quadrantOf, timeSpentMinutes, type Task } from '@frog/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  pullInToday,
  startTimer,
  toggleStar,
  liveLists,
  removeTask,
  reopen,
  unarchive,
  updateTask,
} from '../data/actions';
import { useData } from '../data/store';
import { useUI } from '../data/ui';
import { requestComplete } from '../lib/complete';
import { useIsDesktop, useTaskDetail } from '../lib/hooks';
import { formatMinutes } from '../lib/daily';
import { useToday } from '../lib/time';
import { CheckCircle } from './CheckCircle';
import { CloseIcon } from './Icons';
import { Menu } from './Menu';
import { NotesField } from './NotesField';
import { RepeatPicker } from './RepeatPicker';
import { Sheet } from './Sheet';
import { StepsEditor } from './StepsEditor';
import { useUrgency } from '../lib/queries';

function TitleField({ task }: { task: Task }) {
  const [title, setTitle] = useState(task.title);
  const editing = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing.current) setTitle(task.title);
  }, [task.title]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [title]);

  return (
    <textarea
      ref={ref}
      className="detail__title"
      aria-label="Title"
      rows={1}
      value={title}
      onFocus={() => (editing.current = true)}
      onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => {
        editing.current = false;
        const trimmed = title.trim();
        if (trimmed) updateTask(task.id, { title: trimmed });
        else setTitle(task.title);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function DetailBody({
  task,
  close,
  showClose,
}: {
  task: Task;
  close: () => void;
  showClose: boolean;
}) {
  const navigate = useNavigate();
  const { params } = useTaskDetail();
  const today = useToday();
  const lists = useData((s) => s.lists);
  const urgency = useUrgency();
  const quadrant = quadrantOf(task, urgency);
  const sessions = useData((s) => s.focusSessions);
  const spent = timeSpentMinutes(task.id, sessions);
  const waitingRef = useRef<HTMLInputElement>(null);
  const focusField = params.get('focus');
  const done = task.status === 'done';
  const archived = task.status === 'archived';

  useEffect(() => {
    if (focusField === 'waiting') waitingRef.current?.focus();
  }, [focusField, task.id]);

  const list = lists[task.listId];
  const listOptions = liveLists(lists);
  if (list && list.deleted) listOptions.push(list);

  return (
    <div className="detail">
      <div className="detail__scroll">
        <div className="detail__head">
          <CheckCircle
            checked={done}
            label={done ? 'Reopen task' : 'Complete task'}
            onToggle={() => (done ? reopen(task.id) : void requestComplete(task.id))}
          />
          <TitleField task={task} />
          <Menu
            label="Task options"
            items={[
              !archived && {
                label: task.important ? 'Unstar' : 'Star',
                onSelect: () => toggleStar(task.id),
              },
              !done &&
                !archived &&
                task.due !== today && { label: 'Do today', onSelect: () => pullInToday(task.id) },
              archived && { label: 'Restore', onSelect: () => unarchive(task.id) },
              {
                label: 'Delete',
                danger: true,
                onSelect: () => {
                  close();
                  removeTask(task.id);
                },
              },
            ]}
          />
          {showClose && (
            <button className="icon-btn" aria-label="Close" onClick={close}>
              <CloseIcon />
            </button>
          )}
        </div>

        <dl className="detail__meta">
          <div className="meta-field">
            <dt>
              <label htmlFor="detail-due">Due</label>
            </dt>
            <dd>
              <input
                id="detail-due"
                className="meta-input num"
                type="date"
                value={task.due ?? ''}
                onChange={(e) => updateTask(task.id, { due: e.target.value || null })}
              />
            </dd>
          </div>
          <div className="meta-field">
            <dt>
              <label htmlFor="detail-time">Time</label>
            </dt>
            <dd>
              <input
                id="detail-time"
                className="meta-input num"
                type="time"
                value={task.dueTime ?? ''}
                onChange={(e) =>
                  updateTask(task.id, {
                    dueTime: e.target.value || null,
                    // A time needs a date: today unless one is set.
                    ...(e.target.value && !task.due ? { due: today } : {}),
                  })
                }
              />
            </dd>
          </div>
          <div className="meta-field">
            <dt>
              <label htmlFor="detail-estimate">Estimate (min)</label>
            </dt>
            <dd>
              <input
                id="detail-estimate"
                className="meta-input num"
                type="number"
                inputMode="numeric"
                min={1}
                max={1440}
                placeholder="—"
                defaultValue={task.estimateMinutes ?? ''}
                key={task.estimateMinutes ?? ''}
                onBlur={(e) => {
                  const n = Math.round(Number(e.target.value));
                  const v =
                    e.target.value === ''
                      ? null
                      : n >= 1 && n <= 1440
                        ? n
                        : (task.estimateMinutes ?? null);
                  if (v !== (task.estimateMinutes ?? null))
                    updateTask(task.id, { estimateMinutes: v });
                }}
              />
              {spent > 0 && <span className="meta-note">{formatMinutes(spent)} spent</span>}
            </dd>
          </div>
          {!archived && (
            <div className="meta-field">
              <dt>
                <label htmlFor="detail-repeat">Repeat</label>
              </dt>
              <dd>
                <RepeatPicker task={task} id="detail-repeat" />
              </dd>
            </div>
          )}
          <div className="meta-field">
            <dt>Quadrant</dt>
            <dd>
              <button
                className="meta-button"
                onClick={() => useUI.setState({ moveTaskId: task.id })}
              >
                <span className="q-dot" data-q={quadrant} aria-hidden="true" />
                {QUADRANT_LABEL[quadrant]}
              </button>
            </dd>
          </div>
          <div className="meta-field">
            <dt>
              <label htmlFor="detail-list">List</label>
            </dt>
            <dd>
              <select
                id="detail-list"
                className="meta-input"
                value={task.listId}
                onChange={(e) => updateTask(task.id, { listId: e.target.value })}
              >
                {listOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </dd>
          </div>
          {quadrant === 'delegate' && (
            <>
              <div className="meta-field">
                <dt>
                  <label htmlFor="detail-waiting">Waiting on</label>
                </dt>
                <dd>
                  <input
                    id="detail-waiting"
                    ref={waitingRef}
                    className="meta-input"
                    placeholder="Name"
                    defaultValue={task.waitingOn ?? ''}
                    key={task.waitingOn ?? ''}
                    onBlur={(e) => {
                      const v = e.target.value.trim() || null;
                      if (v !== task.waitingOn) updateTask(task.id, { waitingOn: v });
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                </dd>
              </div>
              <div className="meta-field">
                <dt>
                  <label htmlFor="detail-follow">Follow up</label>
                </dt>
                <dd>
                  <input
                    id="detail-follow"
                    className="meta-input num"
                    type="date"
                    value={task.followUp ?? ''}
                    onChange={(e) => updateTask(task.id, { followUp: e.target.value || null })}
                  />
                </dd>
              </div>
            </>
          )}
        </dl>

        <StepsEditor task={task} slice={params.get('slice') === '1'} />
        <NotesField task={task} />
      </div>

      {!done && !archived && (
        <div className="detail__footer">
          <button
            className="btn btn--primary btn--block"
            onClick={() => {
              startTimer(task.id);
              navigate('/now');
            }}
          >
            Start
          </button>
        </div>
      )}
    </div>
  );
}

/** Bottom sheet on mobile; right panel (420px) beside the list on desktop. */
export function TaskDetail() {
  const { taskId, closeTask } = useTaskDetail();
  const task = useData((s) => (taskId ? s.tasks[taskId] : undefined));
  const isDesktop = useIsDesktop();

  useEffect(() => {
    if (!isDesktop || !task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !(e.target instanceof HTMLTextAreaElement))
        closeTask();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, task, closeTask]);

  if (!task || task.deleted) return null;

  if (isDesktop) {
    return (
      <aside className="panel" aria-label="Task details" key={task.id}>
        <DetailBody task={task} close={closeTask} showClose />
      </aside>
    );
  }
  return (
    <Sheet label="Task details" onClose={closeTask} key={task.id}>
      <DetailBody task={task} close={closeTask} showClose={false} />
    </Sheet>
  );
}
