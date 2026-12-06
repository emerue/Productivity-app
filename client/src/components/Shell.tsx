import { groupLists, isOpen, plannedCount } from '@frog/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { removeTask, startTimer, toggleStar } from '../data/actions';
import { useData } from '../data/store';
import { useUI } from '../data/ui';
import { useModeSchedule } from '../lib/daily';
import { requestComplete } from '../lib/complete';
import { useIsDesktop, useTaskDetail } from '../lib/hooks';
import { useToday } from '../lib/time';
import { isTypingTarget, moveSelection } from '../lib/keyboard';
import { useOtherListsOpen } from '../lib/listGroups';
import {
  CalendarIcon,
  ChevronRight,
  GridIcon,
  ListIcon,
  MenuIcon,
  PlayIcon,
  SunIcon,
} from './Icons';
import { Modal } from './Modal';
import { MoveSheet } from './MoveSheet';
import { TaskActions } from './TaskActions';
import { CaptureBar } from './QuickAdd';
import { SyncNote } from './SyncNote';
import { TaskDetail } from './TaskDetail';
import { ConfirmDialog, Toasts } from './Toasts';

/** Daily navigation: two screens. Plan, Lists and Settings sit in "More" (sidebar on desktop). */
const NAV = [
  { to: '/now', label: 'Now', icon: PlayIcon },
  { to: '/today', label: 'Today', icon: SunIcon },
];
const MORE = [
  { to: '/plan', label: 'Plan', icon: CalendarIcon },
  { to: '/lists', label: 'Lists', icon: ListIcon },
  { to: '/settings', label: 'Settings', icon: GridIcon },
];

/** Open tasks in today's My Day (Frog included) and per list. */
function useOpenCounts() {
  const today = useToday();
  const tasks = useData((s) => s.tasks);
  const day = useData((s) => s.days[today]);
  return useMemo(() => {
    const byList: Record<string, number> = {};
    let todayOpen = 0;
    for (const t of Object.values(tasks)) {
      if (!isOpen(t)) continue;
      if (!t.triage) byList[t.listId] = (byList[t.listId] ?? 0) + 1;
      if (t.due && t.due <= today) todayOpen++;
    }
    return { byList, today: todayOpen, myDay: day ? plannedCount(day, tasks) : 0 };
  }, [tasks, day, today]);
}

function Count({ n }: { n: number | undefined }) {
  return n ? <span className="sidebar__count num">{n}</span> : null;
}

function SidebarList({ id, name, count }: { id: string; name: string; count?: number }) {
  return (
    <li>
      <NavLink to={`/lists/${id}`} className="sidebar__link sidebar__link--list">
        {name}
        <Count n={count} />
      </NavLink>
    </li>
  );
}

function Sidebar() {
  const lists = useData((s) => s.lists);
  const counts = useOpenCounts();
  const { focus, other } = groupLists(lists);
  const [othersOpen, setOthersOpen] = useOtherListsOpen();
  const viewing = useMatch('/lists/:listId')?.params.listId;
  // Without focus lists there's nothing to put first: show every list as before.
  const grouped = focus.length > 0 && other.length > 0;
  const showOthers = !grouped || othersOpen || other.some((l) => l.id === viewing);
  return (
    <nav className="sidebar" aria-label="Main">
      <ul className="sidebar__nav">
        {NAV.map(({ to, label }) => (
          <li key={to}>
            <NavLink to={to} className="sidebar__link">
              {label}
              {to === '/today' && <Count n={counts.today} />}
              {to === '/now' && <RunningDot />}
            </NavLink>
          </li>
        ))}
        <li>
          <NavLink to="/plan" className="sidebar__link">
            Plan
          </NavLink>
        </li>
        <li>
          <NavLink to="/lists" end className="sidebar__link">
            Lists
          </NavLink>
        </li>
      </ul>
      <ul className="sidebar__lists" aria-label={grouped ? 'Focus lists' : 'Lists'}>
        {(grouped ? focus : [...focus, ...other]).map((l) => (
          <SidebarList key={l.id} id={l.id} name={l.name} count={counts.byList[l.id]} />
        ))}
      </ul>
      {grouped && (
        <>
          <button
            className="sidebar__group"
            aria-expanded={showOthers}
            aria-controls="sidebar-other-lists"
            onClick={() => setOthersOpen(!showOthers)}
          >
            Other lists <span className="sidebar__group-count num">{other.length}</span>
            <ChevronRight className="sidebar__group-chevron" />
          </button>
          {showOthers && (
            <ul className="sidebar__lists sidebar__lists--other" id="sidebar-other-lists">
              {other.map((l) => (
                <SidebarList key={l.id} id={l.id} name={l.name} count={counts.byList[l.id]} />
              ))}
            </ul>
          )}
        </>
      )}
      <NavLink to="/settings" className="sidebar__link sidebar__settings">
        Settings
      </NavLink>
    </nav>
  );
}

/** A dot on "Now" while a timer runs (on any device). */
function RunningDot() {
  const running = useData((s) => !!s.settings.timer && !s.settings.timer.pausedAt);
  return running ? <span className="running-dot" aria-label="Timer running" /> : null;
}

function TabBar() {
  const [moreOpen, setMoreOpen] = useState(false);
  const { pathname } = useLocation();
  const inMore = MORE.some(({ to }) => pathname.startsWith(to));
  return (
    <>
      <nav className="tabbar" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className="tabbar__tab">
            <Icon />
            <span>
              {label}
              {to === '/now' && <RunningDot />}
            </span>
          </NavLink>
        ))}
        <button
          className={inMore ? 'tabbar__tab active' : 'tabbar__tab'}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
        >
          <MenuIcon />
          <span>More</span>
        </button>
      </nav>
      {moreOpen && (
        <Modal label="More" onClose={() => setMoreOpen(false)}>
          <ul className="choice-list">
            {MORE.map(({ to, label }) => (
              <li key={to}>
                <Link className="choice" to={to} onClick={() => setMoreOpen(false)}>
                  <span className="choice__label">{label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}

/**
 * Desktop keys: N quick add, J/K select, X complete, S start, F make Frog, E actions,
 * Delete/Backspace delete (with undo), Enter open, Esc close.
 */
function useShortcuts() {
  const navigate = useNavigate();
  const { taskId, openTask } = useTaskDetail();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target))
        return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const selected = useUI.getState().selectedTaskId;
      switch (e.key) {
        case 'n':
        case 'N': {
          const input = document.getElementById('quick-add-input');
          if (input && input.offsetParent !== null) {
            e.preventDefault();
            input.focus();
          }
          break;
        }
        case 'j':
        case 'J':
          e.preventDefault();
          moveSelection(1);
          break;
        case 'k':
        case 'K':
          e.preventDefault();
          moveSelection(-1);
          break;
        case 'x':
        case 'X':
          if (selected) void requestComplete(selected);
          break;
        case 's':
        case 'S':
          if (selected) {
            startTimer(selected);
            navigate('/now');
          }
          break;
        case 'f':
        case 'F':
          // F: star / unstar the selected task.
          if (selected) toggleStar(selected);
          break;
        case 'e':
        case 'E':
          if (selected) {
            e.preventDefault();
            useUI.setState({ actionsTaskId: selected });
          }
          break;
        case 'Delete':
        case 'Backspace':
          if (selected) {
            e.preventDefault();
            removeTask(selected);
          }
          break;
        case 'Enter':
          if (selected && e.target === document.body) {
            e.preventDefault();
            openTask(selected);
          }
          break;
        case 'Escape':
          if (!taskId) useUI.setState({ selectedTaskId: null });
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, openTask, taskId]);
}

export function Shell() {
  const isDesktop = useIsDesktop();
  const { taskId } = useTaskDetail();
  const detailOpen = useData((s) => !!taskId && !!s.tasks[taskId] && !s.tasks[taskId]?.deleted);
  useShortcuts();
  useModeSchedule();

  return (
    <div className={detailOpen && isDesktop ? 'app app--detail' : 'app'}>
      <Sidebar />
      <main className="main">
        <SyncNote />
        <Outlet />
        <CaptureBar />
      </main>
      <TaskDetail />
      <TabBar />
      <MoveSheet />
      <TaskActions />
      <Toasts />
      <ConfirmDialog />
    </div>
  );
}
