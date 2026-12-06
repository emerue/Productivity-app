import { QUADRANT_LABEL, QUADRANTS, type List } from '@frog/shared';
import { useCallback, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from '../components/Icons';
import { Menu } from '../components/Menu';
import { Modal } from '../components/Modal';
import { QuickAddInline } from '../components/QuickAdd';
import { TaskRow } from '../components/TaskRow';
import { deleteList, liveLists, renameList, unarchive } from '../data/actions';
import { useData } from '../data/store';
import { askConfirm, useUI } from '../data/ui';
import { closedTasks, rankByQuadrant, useUrgency } from '../lib/queries';
import { useIsDesktop, useTaskDetail } from '../lib/hooks';
import { useVisibleTasks } from '../lib/keyboard';
import { readTaskSort, sortTasks, TASK_SORTS, writeTaskSort, type TaskSort } from '../lib/sort';
import { formatDateLong, periodLeft, useToday } from '../lib/time';
import { ListSettings } from '../components/ListSettings';

function BackToLists() {
  return (
    <Link to="/lists" className="icon-btn back-link" aria-label="Back to Lists">
      <ChevronLeft />
    </Link>
  );
}

function DeleteListDialog({
  list,
  taskCount,
  onClose,
}: {
  list: List;
  taskCount: number;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const lists = useData((s) => s.lists);
  const others = liveLists(lists).filter((l) => l.id !== list.id);
  const [target, setTarget] = useState(others[0]?.id ?? '');
  return (
    <Modal label="Delete list" onClose={onClose}>
      <h2 className="modal-title">Delete {list.name}?</h2>
      <p className="modal-text">
        It has {taskCount} {taskCount === 1 ? 'task' : 'tasks'}. Move{' '}
        {taskCount === 1 ? 'it' : 'them'} to:
      </p>
      <label className="visually-hidden" htmlFor="move-to-list">
        Move tasks to
      </label>
      <select
        id="move-to-list"
        className="field"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        {others.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <div className="dialog__actions modal-actions">
        <button className="btn btn--text" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn--danger"
          disabled={!target}
          onClick={() => {
            onClose();
            deleteList(list.id, target);
            navigate('/lists', { replace: true });
          }}
        >
          Move and delete
        </button>
      </div>
    </Modal>
  );
}

function ListHeader({ list, taskCount }: { list: List; taskCount: number }) {
  const navigate = useNavigate();
  const lists = useData((s) => s.lists);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(list.name);
  const [deleting, setDeleting] = useState(false);
  const closeDelete = useCallback(() => setDeleting(false), []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const onlyList = liveLists(lists).length <= 1;

  const save = () => {
    renameList(list.id, name);
    setRenaming(false);
  };

  return (
    <header className="screen-head">
      <BackToLists />
      {renaming ? (
        <input
          className="field screen-head__rename"
          aria-label="List name"
          value={name}
          maxLength={80}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') {
              setName(list.name);
              setRenaming(false);
            }
          }}
        />
      ) : (
        <h1>{list.name}</h1>
      )}
      <Menu
        label="List options"
        items={[
          { label: 'List settings', onSelect: () => setSettingsOpen(true) },
          {
            label: 'Rename',
            onSelect: () => {
              setName(list.name);
              setRenaming(true);
            },
          },
          {
            label: 'Delete list',
            danger: true,
            disabled: onlyList,
            onSelect: async () => {
              if (taskCount > 0) {
                setDeleting(true);
              } else if (await askConfirm(`Delete ${list.name}?`, 'Delete')) {
                deleteList(list.id, null);
                navigate('/lists', { replace: true });
              }
            },
          },
        ]}
      />
      {deleting && <DeleteListDialog list={list} taskCount={taskCount} onClose={closeDelete} />}
      {settingsOpen && <ListSettings list={list} onClose={closeSettings} />}
    </header>
  );
}

/** Open count and the sort menu, under the list's quick add. */
function ListToolbar({
  count,
  sort,
  onSort,
}: {
  count: number;
  sort: TaskSort;
  onSort: (s: TaskSort) => void;
}) {
  return (
    <div className="list-toolbar">
      <span className="list-toolbar__count num">
        {count} open {count === 1 ? 'task' : 'tasks'}
      </span>
      <label className="list-toolbar__sort">
        <span>Sort</span>
        <select
          className="pill-select"
          value={sort}
          onChange={(e) => onSort(e.target.value as TaskSort)}
        >
          {TASK_SORTS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Goal, why and time left, above the tasks of any list that has a goal. */
function GoalBanner({ list }: { list: List }) {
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

function OneList({ list }: { list: List }) {
  const today = useToday();
  const isDesktop = useIsDesktop();
  const tasks = useData((s) => s.tasks);
  const lingering = useUI((s) => s.lingering);
  const ctx = useUrgency();
  const [showDone, setShowDone] = useState(false);
  const [sort, setSort] = useState<TaskSort>(readTaskSort);
  const changeSort = (next: TaskSort) => {
    setSort(next);
    writeTaskSort(next);
  };

  const { groups, flat, done, total } = useMemo(() => {
    const inList = Object.values(tasks).filter((t) => !t.deleted && t.listId === list.id);
    const { ranked, groups: g } = rankByQuadrant(inList, lingering, ctx);
    const f = sort === 'priority' ? ranked : sortTasks(ranked, sort);
    const d = inList
      .filter((t) => t.status === 'done')
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
    return { groups: g, flat: f, done: d, total: inList.length };
  }, [tasks, list.id, ctx, lingering, sort]);

  const openCount = flat.filter((t) => t.status === 'open').length;
  useVisibleTasks([
    ...(sort === 'priority'
      ? QUADRANTS.flatMap((q) => groups[q].map((t) => t.id))
      : flat.map((t) => t.id)),
    ...(showDone ? done.map((t) => t.id) : []),
  ]);

  return (
    <section className="screen list-view">
      <div className="screen-top">
        <ListHeader list={list} taskCount={total} />
        <QuickAddInline />
        {flat.length > 0 && <ListToolbar count={openCount} sort={sort} onSort={changeSort} />}
      </div>
      <GoalBanner list={list} />
      {flat.length === 0 && (
        <p className="empty">
          {isDesktop ? 'No tasks here yet. Add one above.' : 'No tasks here yet. Add one with +.'}
        </p>
      )}
      {sort === 'priority'
        ? QUADRANTS.filter((q) => groups[q].length > 0).map((q) => (
            <section key={q} className="group" aria-labelledby={`group-${q}`}>
              <h2 className="group__title" id={`group-${q}`}>
                <span className="q-dot" data-q={q} aria-hidden="true" />
                {QUADRANT_LABEL[q]}
              </h2>
              <div className="rows" role="list">
                {groups[q].map((t) => (
                  <TaskRow key={t.id} task={t} today={today} />
                ))}
              </div>
            </section>
          ))
        : flat.length > 0 && (
            <div className="rows list-view__flat" role="list" aria-label={`${list.name} tasks`}>
              {flat.map((t) => (
                <TaskRow key={t.id} task={t} today={today} />
              ))}
            </div>
          )}
      {done.length > 0 && (
        <section className="group group--done">
          <button
            className="group__toggle"
            aria-expanded={showDone}
            onClick={() => setShowDone((s) => !s)}
          >
            <span>
              Completed <span className="num">({done.length})</span>
            </span>
            <ChevronRight className="group__chevron" />
          </button>
          {showDone && (
            <div className="rows scroll-box" role="list">
              {done.map((t) => (
                <TaskRow key={t.id} task={t} today={today} />
              ))}
            </div>
          )}
        </section>
      )}
    </section>
  );
}

function ClosedTasks({ status }: { status: 'done' | 'archived' }) {
  const today = useToday();
  const tasks = useData((s) => s.tasks);
  const lists = useData((s) => s.lists);
  const { openTask } = useTaskDetail();
  const items = useMemo(() => closedTasks(tasks, status), [tasks, status]);
  useVisibleTasks(status === 'done' ? items.map((t) => t.id) : []);
  const title = status === 'done' ? 'Completed' : 'Archived';

  return (
    <section className="screen list-view">
      <div className="screen-top">
        <header className="screen-head">
          <BackToLists />
          <h1>{title}</h1>
        </header>
      </div>
      {items.length === 0 && (
        <p className="empty">
          {status === 'done' ? 'Nothing completed yet.' : 'Nothing archived.'}
        </p>
      )}
      {status === 'done' ? (
        <div className="rows" role="list">
          {items.map((t) => (
            <TaskRow key={t.id} task={t} today={today} showList />
          ))}
        </div>
      ) : (
        <>
          <ul className="rows archived">
            {items.map((t) => (
              <li key={t.id} className="archived__row">
                <button className="archived__main" onClick={() => openTask(t.id)}>
                  <span className="row__title">{t.title}</span>
                  <span className="row__sub">{lists[t.listId]?.name}</span>
                </button>
                <button className="btn btn--text btn--small" onClick={() => unarchive(t.id)}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function ListScreen() {
  const { listId } = useParams();
  const list = useData((s) => (listId ? s.lists[listId] : undefined));
  const settled = useData((s) => s.sync.settled);
  if (listId === 'completed') return <ClosedTasks status="done" />;
  if (listId === 'archived') return <ClosedTasks status="archived" />;
  // A list made on another device may arrive with the first sync; wait for it.
  if (!list && !settled) return <section className="screen list-view" aria-busy="true" />;
  if (!list || list.deleted) return <Navigate to="/lists" replace />;
  return <OneList key={list.id} list={list} />;
}
