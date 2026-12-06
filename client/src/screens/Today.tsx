import { timerElapsedMs, triageDue, triageTasks, type Task } from '@frog/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GoalBanner } from '../components/GoalBanner';
import { ChevronRight, PlayIcon, StarIcon } from '../components/Icons';
import { ModeSwitcher } from '../components/ModeSwitcher';
import { PlanBanner } from '../components/PlanBanner';
import { TaskRow } from '../components/TaskRow';
import { TriageRows } from '../components/Triage';
import { markTriageSeen, pullInToday, startTimer, toggleStar } from '../data/actions';
import { useData } from '../data/store';
import { formatElapsed, useClock, useModeList, useTodayView } from '../lib/daily';
import { useVisibleTasks } from '../lib/keyboard';
import { formatHeaderDate, useNow, useToday } from '../lib/time';

/** A running timer elsewhere: one line that opens Now. */
function TimerStrip() {
  const timer = useData((s) => s.settings.timer ?? null);
  const task = useData((s) => (timer ? s.tasks[timer.taskId] : undefined));
  const now = useClock(!!timer && !timer.pausedAt);
  if (!timer || !task) return null;
  return (
    <Link to="/now" className="timer-strip" data-paused={!!timer.pausedAt || undefined}>
      <span className="timer-strip__dot" aria-hidden="true" />
      <span className="timer-strip__title">{task.title}</span>
      <span className="timer-strip__time num">
        {timer.pausedAt ? 'Paused' : formatElapsed(timerElapsedMs(timer, now))}
      </span>
    </Link>
  );
}

/** Today's triage, from 21:00, once a day: unfiled tasks with one-tap list buttons. */
function TriageCard() {
  const tasks = useData((s) => s.tasks);
  const settings = useData((s) => s.settings);
  const today = useToday();
  const now = useNow(30_000); // re-checks the 21:00 start while the app is open
  const waiting = triageTasks(tasks);
  if (!triageDue(settings, today, waiting.length, now)) return null;
  return (
    <section className="triage-card" aria-labelledby="triage-title">
      <div className="triage-card__head">
        <h2 id="triage-title">
          File {waiting.length} {waiting.length === 1 ? 'task' : 'tasks'}
        </h2>
        <button className="btn btn--text btn--small" onClick={markTriageSeen}>
          Later
        </button>
      </div>
      <TriageRows tasks={waiting} />
    </section>
  );
}

/** An undated task offered for today: Today dates it, ▶ starts it. */
function PullInRow({ task, showList }: { task: Task; showList: boolean }) {
  const navigate = useNavigate();
  const list = useData((s) => (showList ? s.lists[task.listId]?.name : undefined));
  return (
    <li className="pull-row">
      <button
        className="icon-btn row__star"
        aria-label={task.important ? `Unstar ${task.title}` : `Star ${task.title}`}
        aria-pressed={task.important}
        onClick={() => toggleStar(task.id)}
      >
        <StarIcon filled={task.important} />
      </button>
      <span className="pull-row__title">
        {task.title}
        {list && <span className="row__list">{list}</span>}
      </span>
      <button className="btn btn--secondary btn--small" onClick={() => pullInToday(task.id)}>
        Today
      </button>
      <button
        className="icon-btn row__start"
        aria-label={`Start ${task.title}`}
        onClick={() => {
          startTimer(task.id);
          navigate('/now');
        }}
      >
        <PlayIcon />
      </button>
    </li>
  );
}

const GROUPS = [
  ['overdue', 'Overdue'],
  ['anytime', 'Anytime today'],
  ['morning', 'Morning'],
  ['afternoon', 'Afternoon'],
  ['evening', 'Evening'],
] as const;

export function TodayScreen() {
  const today = useToday();
  const list = useModeList();
  const view = useTodayView();
  const [showDone, setShowDone] = useState(false);
  const all = list === null;
  useVisibleTasks(GROUPS.flatMap(([k]) => view[k].map((t) => t.id)));

  return (
    <section className="screen today">
      <div className="screen-top">
        <header className="screen-head">
          <ModeSwitcher />
          <span className="screen-head__date">{formatHeaderDate(today)}</span>
        </header>
      </div>
      {list && <GoalBanner list={list} />}
      <TimerStrip />
      <TriageCard />
      <PlanBanner today={today} />

      {view.openCount === 0 && (
        <p className="today__empty">
          Nothing dated today{list ? ` in ${list.name}` : ''}. Pull something in below, or add a
          task.
        </p>
      )}

      {GROUPS.map(([key, title]) =>
        view[key].length > 0 ? (
          <section key={key} className="group today__group" data-group={key}>
            <h2 className="group__title">
              {title} <span className="today__count num">{view[key].length}</span>
            </h2>
            <div className="rows" role="list" aria-label={title}>
              {view[key].map((t) => (
                <TaskRow key={t.id} task={t} today={today} showList={all} />
              ))}
            </div>
          </section>
        ) : null,
      )}

      {view.pullIn.length > 0 && (
        <section className="pull" aria-labelledby="pull-title">
          <h2 className="pull__title" id="pull-title">
            Pull in{list ? ` from ${list.name}` : ''}
          </h2>
          <p className="pull__hint">Undated tasks: newest first, then starred.</p>
          <ul className="pull__list">
            {view.pullIn.map((t) => (
              <PullInRow key={t.id} task={t} showList={all} />
            ))}
          </ul>
        </section>
      )}

      {view.done.length > 0 && (
        <section className="group group--done">
          <button
            className="group__toggle"
            aria-expanded={showDone}
            onClick={() => setShowDone((s) => !s)}
          >
            <span>
              Done today <span className="num">({view.done.length})</span>
            </span>
            <ChevronRight className="group__chevron" />
          </button>
          {showDone && (
            <div className="rows scroll-box" role="list">
              {view.done.map((t) => (
                <TaskRow key={t.id} task={t} today={today} showList={all} />
              ))}
            </div>
          )}
        </section>
      )}
    </section>
  );
}
