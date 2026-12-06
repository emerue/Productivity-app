import {
  nextAction,
  nextUp,
  stepProgress,
  timerElapsedMs,
  timeSpentMinutes,
  type Task,
} from '@frog/shared';
import { useEffect, useState } from 'react';
import { GoalBanner } from '../components/GoalBanner';
import { PauseIcon, PlayIcon, StarIcon } from '../components/Icons';
import { ModeSwitcher } from '../components/ModeSwitcher';
import { pauseTimer, resumeTimer, startTimer, stopTimer, toggleStar } from '../data/actions';
import { useData } from '../data/store';
import { showToast } from '../data/ui';
import { formatElapsed, formatMinutes, useClock, useModeList, useTodayView } from '../lib/daily';
import { useTaskDetail } from '../lib/hooks';
import { formatDue, useToday } from '../lib/time';
import { acquireWakeLock, releaseWakeLock } from '../lib/wakeLock';

function TaskHeading({ task }: { task: Task }) {
  const today = useToday();
  const list = useData((s) => s.lists[task.listId]?.name);
  const { openTask } = useTaskDetail();
  const steps = stepProgress(task);
  const next = nextAction(task);
  const meta = [
    task.due
      ? `Due ${formatDue(task.due, today).toLowerCase()}${task.dueTime ? ` ${task.dueTime}` : ''}`
      : null,
    steps.total > 0 ? `${steps.done} of ${steps.total} steps` : null,
  ].filter(Boolean);
  return (
    <div className="now__task">
      <p className="now__list">{list}</p>
      <div className="now__title-row">
        <button className="now__title" onClick={() => openTask(task.id)}>
          {task.title}
        </button>
        <button
          className="icon-btn now__star"
          aria-label={task.important ? 'Unstar' : 'Star'}
          aria-pressed={task.important}
          onClick={() => toggleStar(task.id)}
        >
          <StarIcon size={22} filled={task.important} />
        </button>
      </div>
      {meta.length > 0 && <p className="now__meta">{meta.join(' · ')}</p>}
      {next && <p className="now__next-step">Next step: {next.title}</p>}
    </div>
  );
}

function UpNext({ tasks, label }: { tasks: Task[]; label: string }) {
  const list = (id: string) => useData.getState().lists[id]?.name;
  if (tasks.length === 0) return null;
  return (
    <section className="up-next" aria-labelledby="up-next-title">
      <h2 className="up-next__title" id="up-next-title">
        {label}
      </h2>
      <ul>
        {tasks.map((t) => (
          <li key={t.id} className="up-next__row">
            <span className="up-next__name">
              {t.important && <StarIcon size={14} filled className="up-next__star" />}
              {t.title}
            </span>
            <span className="up-next__list">{list(t.listId)}</span>
            <button
              className="icon-btn row__start"
              aria-label={`Start ${t.title}`}
              onClick={() => startTimer(t.id)}
            >
              <PlayIcon />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NowScreen() {
  const timer = useData((s) => s.settings.timer ?? null);
  const task = useData((s) => (timer ? s.tasks[timer.taskId] : undefined));
  const sessions = useData((s) => s.focusSessions);
  const wakeLock = useData((s) => s.settings.wakeLock);
  const list = useModeList();
  const view = useTodayView();
  const now = useClock(!!timer && !timer.pausedAt);
  const [justDone, setJustDone] = useState<{ title: string; minutes: number } | null>(null);
  const running = !!timer && !!task && !task.deleted;

  // Keep the screen on while a timer runs (Settings → Keep the screen on).
  useEffect(() => {
    if (!running || timer?.pausedAt || !wakeLock) return;
    void acquireWakeLock();
    return () => void releaseWakeLock();
  }, [running, timer?.pausedAt, wakeLock]);

  // A new timer (from Up next or another device) clears the "done" note.
  useEffect(() => {
    if (running) setJustDone(null);
  }, [running, timer?.taskId]);

  const upNext = nextUp(view, timer?.taskId, running ? 3 : 4);
  const suggestion = running ? null : upNext[0];
  const rest = running ? upNext : upNext.slice(1);

  const done = () => {
    if (!task) return;
    const title = task.title;
    const r = stopTimer(true);
    if (r) setJustDone({ title, minutes: r.minutes });
  };
  const stop = () => {
    const r = stopTimer(false);
    if (r) showToast(`Stopped · ${formatMinutes(r.minutes)} logged`);
  };

  const elapsed = timer ? timerElapsedMs(timer, now) : 0;
  const estimateMs = (timer?.estimateMinutes ?? 0) * 60_000;
  const over = estimateMs > 0 && elapsed >= 2 * estimateMs;

  return (
    <section className="screen now">
      <div className="screen-top">
        <header className="screen-head">
          <ModeSwitcher />
        </header>
      </div>
      {list && <GoalBanner list={list} />}

      {running && task ? (
        <div className="now__card" data-paused={!!timer.pausedAt || undefined}>
          <TaskHeading task={task} />
          <p className="now__clock num" data-over={over || undefined} aria-live="off">
            {formatElapsed(elapsed)}
          </p>
          <p className="now__clock-sub">
            {timer.pausedAt
              ? 'Paused'
              : timer.estimateMinutes
                ? `of ~${formatMinutes(timer.estimateMinutes)}${over ? ' · over twice the estimate' : ''}`
                : 'Running'}
            {' · '}
            {formatMinutes(timeSpentMinutes(task.id, sessions))} before this
          </p>
          <div className="now__buttons">
            {timer.pausedAt ? (
              <button className="btn btn--secondary now__btn" onClick={resumeTimer}>
                <PlayIcon /> Resume
              </button>
            ) : (
              <button className="btn btn--secondary now__btn" onClick={pauseTimer}>
                <PauseIcon /> Pause
              </button>
            )}
            <button className="btn btn--primary now__btn" onClick={done}>
              Done
            </button>
          </div>
          <button className="btn btn--text btn--small now__stop" onClick={stop}>
            Stop without finishing
          </button>
        </div>
      ) : (
        <div className="now__card now__card--idle">
          {justDone && (
            <p className="now__done" role="status">
              Done · {justDone.title} · {formatMinutes(justDone.minutes)}
            </p>
          )}
          {suggestion ? (
            <>
              <p className="now__label">{justDone ? 'Next' : 'Start with'}</p>
              <TaskHeading task={suggestion} />
              <button
                className="btn btn--primary btn--block now__start"
                onClick={() => startTimer(suggestion.id)}
              >
                <PlayIcon /> Start
              </button>
            </>
          ) : (
            <p className="now__empty">
              Nothing to do{list ? ` in ${list.name}` : ''} today. Add a task below, or pull one in
              on Today.
            </p>
          )}
        </div>
      )}

      <UpNext tasks={rest} label="Next up" />
    </section>
  );
}
