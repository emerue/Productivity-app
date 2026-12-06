import { liveLists, triageTasks } from '@frog/shared';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight } from '../components/Icons';
import { useData } from '../data/store';

function HubLink({ to, title, hint }: { to: string; title: string; hint: string }) {
  return (
    <li>
      <Link to={to} className="hub__row">
        <span className="hub__text">
          <span className="hub__title">{title}</span>
          <span className="hub__hint">{hint}</span>
        </span>
        <ChevronRight className="list-index__chevron" />
      </Link>
    </li>
  );
}

/** Plan: the weekly review's home. Out of daily navigation on purpose. */
export function PlanHub() {
  const navigate = useNavigate();
  const tasks = useData((s) => s.tasks);
  const lists = useData((s) => s.lists);
  const waiting = triageTasks(tasks).length;
  return (
    <section className="screen hub">
      <div className="screen-top">
        <header className="screen-head">
          <h1>Plan</h1>
        </header>
      </div>
      <ul className="hub__list">
        <HubLink
          to="/plan/day"
          title="Plan tomorrow"
          hint="Leftovers, choose tasks, pick the first one"
        />
        <HubLink to="/plan/day?day=today" title="Plan today" hint="The same, for today" />
        <HubLink
          to="/agenda?view=week"
          title="Week"
          hint="What's due and planned each day, and repeats"
        />
        <HubLink
          to="/matrix"
          title="Matrix"
          hint="Do, Schedule, Delegate, Drop: the weekly review"
        />
        <HubLink
          to="/triage"
          title="Triage"
          hint={
            waiting ? `${waiting} unfiled ${waiting === 1 ? 'task' : 'tasks'}` : 'Nothing unfiled'
          }
        />
      </ul>
      <label className="hub__review">
        <span className="hub__title">Review a list</span>
        <span className="hub__hint">
          Move each task to the right list, or keep it. Oldest first.
        </span>
        <select
          className="field"
          value=""
          onChange={(e) => e.target.value && navigate(`/triage?list=${e.target.value}`)}
        >
          <option value="">Choose a list…</option>
          {liveLists(lists).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
