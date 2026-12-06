import { isOpen, triageTasks } from '@frog/shared';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft } from '../components/Icons';
import { TriageRows } from '../components/Triage';
import { markTriageSeen } from '../data/actions';
import { useData } from '../data/store';

/**
 * /triage: unfiled tasks. /triage?list=<id>: review an existing list (e.g. the
 * Personal backlog), oldest first, with Keep to leave a task where it is.
 */
export function TriageScreen() {
  const [params] = useSearchParams();
  const tasks = useData((s) => s.tasks);
  const lists = useData((s) => s.lists);
  const reviewId = params.get('list');
  const review = reviewId ? lists[reviewId] : undefined;
  const [handled, setHandled] = useState<Set<string>>(() => new Set());

  const rows = useMemo(() => {
    if (!review) return triageTasks(tasks);
    return Object.values(tasks)
      .filter((t) => isOpen(t) && t.listId === review.id && !t.triage)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [tasks, review]);
  const visible = rows.filter((t) => !handled.has(t.id));

  return (
    <section className="screen triage-screen">
      <div className="screen-top">
        <header className="screen-head">
          <Link to="/plan" className="icon-btn back-link" aria-label="Back to Plan">
            <ChevronLeft />
          </Link>
          <h1>{review ? `Triage ${review.name}` : 'Triage'}</h1>
          <span className="screen-head__date num">{visible.length} left</span>
        </header>
      </div>
      <p className="triage-screen__lead">
        {review
          ? `Move each task to the list it belongs in, or Keep it in ${review.name}.`
          : 'Tasks added in All lists without a #list. Tap the list each belongs in.'}
      </p>
      <TriageRows
        tasks={visible}
        keepIn={review?.id}
        onHandled={(id) => setHandled((s) => new Set(s).add(id))}
      />
      {visible.length === 0 && (
        <p className="empty">
          All filed.{' '}
          <Link to="/today" onClick={() => !review && markTriageSeen()}>
            Back to Today
          </Link>
        </p>
      )}
    </section>
  );
}
