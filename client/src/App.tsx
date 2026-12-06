import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { Shell } from './components/Shell';
import { startTimer } from './data/actions';
import { useData } from './data/store';
import { boot } from './data/sync';
import { applyTheme } from './lib/theme';
import { AgendaScreen } from './screens/Agenda';
import { ListsScreen } from './screens/Lists';
import { ListScreen } from './screens/ListView';
import { LoginScreen } from './screens/Login';
import { MatrixScreen, QuadrantScreen } from './screens/Matrix';
import { NowScreen } from './screens/Now';
import { PlanScreen } from './screens/Plan';
import { PlanHub } from './screens/PlanHub';
import { SettingsScreen } from './screens/Settings';
import { TodayScreen } from './screens/Today';
import { TriageScreen } from './screens/TriageScreen';

/** Opening the app: Now while a timer runs (on any device), otherwise Today. */
function Home() {
  const running = useData((s) => !!s.settings.timer);
  return <Navigate to={running ? '/now' : '/today'} replace />;
}

/** Old Focus links and notification taps: start that task, show it on Now. */
function StartAndShow() {
  const { taskId } = useParams();
  useEffect(() => {
    if (taskId) startTimer(taskId);
  }, [taskId]);
  return <Navigate to="/now" replace />;
}

export function App() {
  const status = useData((s) => s.status);
  const theme = useData((s) => s.settings.theme);

  useEffect(() => {
    void boot();
  }, []);

  useEffect(() => {
    if (status === 'ready') applyTheme(theme);
  }, [status, theme]);

  if (status === 'loading') return <div className="boot" aria-busy="true" />;

  return (
    <BrowserRouter>
      {status === 'ready' ? (
        <Routes>
          <Route path="/login" element={<LoginScreen />} />
          <Route path="/focus/:taskId" element={<StartAndShow />} />
          <Route path="/plan/day" element={<PlanScreen />} />
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route path="now" element={<NowScreen />} />
            <Route path="today" element={<TodayScreen />} />
            <Route path="plan" element={<PlanHub />} />
            <Route path="triage" element={<TriageScreen />} />
            <Route path="agenda" element={<AgendaScreen />} />
            <Route path="matrix" element={<MatrixScreen />} />
            <Route path="matrix/:quadrant" element={<QuadrantScreen />} />
            <Route path="lists" element={<ListsScreen />} />
            <Route path="lists/:listId" element={<ListScreen />} />
            <Route path="settings" element={<SettingsScreen />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      ) : (
        <Routes>
          <Route path="*" element={<LoginScreen />} />
        </Routes>
      )}
    </BrowserRouter>
  );
}
