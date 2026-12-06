import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { groupLists, isOpen, type List } from '@frog/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, GripIcon, SearchIcon } from '../components/Icons';
import { QuickAddInline } from '../components/QuickAdd';
import { TaskRow } from '../components/TaskRow';
import { createList, reorderFocusLists } from '../data/actions';
import { useData } from '../data/store';
import { useVisibleTasks } from '../lib/keyboard';
import { useOtherListsOpen } from '../lib/listGroups';
import { searchTasks } from '../lib/queries';
import { useToday } from '../lib/time';

function NewList() {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  if (!adding) {
    return (
      <button className="btn btn--text list-index__new" onClick={() => setAdding(true)}>
        New list
      </button>
    );
  }
  const save = () => {
    if (name.trim()) createList(name);
    setName('');
    setAdding(false);
  };
  return (
    <div className="list-index__new-field">
      <label className="visually-hidden" htmlFor="new-list">
        List name
      </label>
      <input
        id="new-list"
        className="field"
        placeholder="List name"
        autoFocus
        value={name}
        maxLength={80}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') {
            setName('');
            setAdding(false);
          }
        }}
      />
    </div>
  );
}

function SearchResults({ query }: { query: string }) {
  const tasks = useData((s) => s.tasks);
  const today = useToday();
  const results = useMemo(() => searchTasks(tasks, query), [tasks, query]);
  useVisibleTasks(results.map((t) => t.id));

  if (results.length === 0) return <p className="empty">No tasks match “{query.trim()}”.</p>;
  return (
    <div className="rows" role="list" aria-label="Search results">
      {results.map((t) => (
        <TaskRow key={t.id} task={t} today={today} showList />
      ))}
    </div>
  );
}

function ListLink({ list, count }: { list: List; count: number }) {
  return (
    <Link to={`/lists/${list.id}`} className="list-index__row">
      <span className="list-index__name">{list.name}</span>
      <span className="list-index__count num">{count}</span>
      <ChevronRight className="list-index__chevron" />
    </Link>
  );
}

/** A focus list with a drag handle (the handle alone drags, so scrolling stays free). */
function SortableFocusRow({ list, count }: { list: List; count: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: list.id,
  });
  return (
    <li
      ref={setNodeRef}
      className="list-index__item list-index__item--focus"
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        className="icon-btn list-index__grip"
        aria-label={`Reorder ${list.name}`}
        {...attributes}
        {...listeners}
      >
        <GripIcon />
      </button>
      <ListLink list={list} count={count} />
    </li>
  );
}

function FocusLists({ lists, counts }: { lists: List[]; counts: Record<string, number> }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = lists.map((l) => l.id);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) reorderFocusLists(arrayMove(ids, from, to));
  };
  return (
    <section aria-labelledby="focus-lists-title">
      <h2 className="list-index__group" id="focus-lists-title">
        Focus
      </h2>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="list-index list-index--focus">
            {lists.map((l) => (
              <SortableFocusRow key={l.id} list={l} count={counts[l.id] ?? 0} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
    </section>
  );
}

export function ListsScreen() {
  const [query, setQuery] = useState('');
  const lists = useData((s) => s.lists);
  const tasks = useData((s) => s.tasks);

  const { focus, other } = groupLists(lists);
  const [othersOpen, setOthersOpen] = useOtherListsOpen();

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    let done = 0;
    let archived = 0;
    for (const t of Object.values(tasks)) {
      if (t.deleted) continue;
      if (isOpen(t)) c[t.listId] = (c[t.listId] ?? 0) + 1;
      else if (t.status === 'done') done++;
      else archived++;
    }
    return { byList: c, done, archived };
  }, [tasks]);

  return (
    <section className="screen lists">
      <div className="screen-top">
        <header className="screen-head">
          <h1>Lists</h1>
        </header>
        <QuickAddInline />
        <div className="search">
          <SearchIcon className="search__icon" />
          <label className="visually-hidden" htmlFor="search">
            Search tasks
          </label>
          <input
            id="search"
            className="field search__input"
            type="search"
            placeholder="Search tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {query.trim() ? (
        <SearchResults query={query} />
      ) : (
        <>
          {focus.length > 0 && <FocusLists lists={focus} counts={counts.byList} />}
          {focus.length > 0 && other.length > 0 && (
            <button
              className="list-index__group list-index__toggle"
              aria-expanded={othersOpen}
              aria-controls="other-lists"
              onClick={() => setOthersOpen(!othersOpen)}
            >
              <span>
                Other lists <span className="num">({other.length})</span>
              </span>
              <ChevronRight className="list-index__toggle-chevron" />
            </button>
          )}
          {(focus.length === 0 || othersOpen) && other.length > 0 && (
            <ul className="list-index" id="other-lists">
              {other.map((l) => (
                <li key={l.id}>
                  <ListLink list={l} count={counts.byList[l.id] ?? 0} />
                </li>
              ))}
            </ul>
          )}
          <NewList />
          <ul className="list-index list-index--closed">
            <li>
              <Link to="/lists/completed" className="list-index__row">
                <span className="list-index__name">Completed</span>
                <span className="list-index__count num">{counts.done}</span>
                <ChevronRight className="list-index__chevron" />
              </Link>
            </li>
            <li>
              <Link to="/lists/archived" className="list-index__row">
                <span className="list-index__name">Archived</span>
                <span className="list-index__count num">{counts.archived}</span>
                <ChevronRight className="list-index__chevron" />
              </Link>
            </li>
          </ul>
        </>
      )}
    </section>
  );
}
