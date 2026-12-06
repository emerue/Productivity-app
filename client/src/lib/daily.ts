import { buildToday, modeList, scheduledMode, type List, type TodayView } from '@frog/shared';
import { useEffect, useMemo, useState } from 'react';
import { setMode } from '../data/actions';
import { useData } from '../data/store';
import { useToday } from './time';

/** The current mode's list, or null for "All lists". */
export function useModeList(): List | null {
  const lists = useData((s) => s.lists);
  const mode = useData((s) => s.settings.mode ?? null);
  return useMemo(() => modeList({ mode }, lists), [mode, lists]);
}

/** Today for the current mode (or for `list` when given). */
export function useTodayView(list?: List | null): TodayView {
  const mode = useModeList();
  const target = list === undefined ? mode : list;
  const tasks = useData((s) => s.tasks);
  const urgencyWindowDays = useData((s) => s.settings.urgencyWindowDays);
  const today = useToday();
  return useMemo(
    () => buildToday(tasks, today, target, { urgencyWindowDays, nowIso: new Date().toISOString() }),
    // `today` changes at the day boundary; tasks on every edit.
    [tasks, today, target, urgencyWindowDays],
  );
}

/** Ticks every second while `active`, for a live timer. */
export function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    const onVisible = () => document.visibilityState === 'visible' && setNow(Date.now());
    document.addEventListener('visibilitychange', onVisible);
    setNow(Date.now());
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active]);
  return now;
}

/**
 * Switches the mode when a scheduled block starts (checked every 30 s while
 * the app is open). A manual switch holds until the next block.
 */
export function useModeSchedule(): void {
  const lists = useData((s) => s.lists);
  const settings = useData((s) => s.settings);
  useEffect(() => {
    const check = () => {
      const next = scheduledMode(settings, lists, new Date());
      if (next) setMode(next.mode, next.modeBlock);
    };
    check();
    const id = setInterval(check, 30_000);
    return () => clearInterval(id);
  }, [lists, settings]);
}

/** "0:23:41" under an hour shows "23:41". */
export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** "1h 20m", "45m", "0m". */
export function formatMinutes(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}
