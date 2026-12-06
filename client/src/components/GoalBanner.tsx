import type { List } from '@frog/shared';
import { formatDateLong, periodLeft, useToday } from '../lib/time';

/** Goal, why and time left, above the tasks of any list that has a goal. */
export function GoalBanner({ list }: { list: List }) {
  const today = useToday();
  if (!list.goal) return null;
  const left = periodLeft(list.periodEnd, today);
  const ended = !!list.periodEnd && list.periodEnd < today;
  return (
    <aside className="goal-banner" aria-label="List goal" data-ended={ended || undefined}>
      <p className="goal-banner__goal">{list.goal}</p>
      {list.why && <p className="goal-banner__why">{list.why}</p>}
      {left && (
        <p className="goal-banner__left num">
          {left}
          {!ended && list.periodEnd ? ` · ends ${formatDateLong(list.periodEnd, today)}` : ''}
        </p>
      )}
    </aside>
  );
}
