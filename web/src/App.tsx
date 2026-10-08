import { useMemo, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { ErrorBoundary } from './components/ErrorBoundary';
import { ShortcutHelp } from './components/ShortcutHelp';
import { Header } from './Header';
import { useAuth } from './lib/auth';
import { useFollowPlatform } from './lib/platform';
import { useShortcuts, type Shortcut } from './lib/shortcuts';
import { EntityDetail } from './pages/EntityDetail';
import { Library } from './pages/Library';
import { Login } from './pages/Login';
import { Rigs } from './pages/Rigs';
import { Jobs } from './pages/Jobs';
import { Upload } from './pages/Upload';

/** The shortcuts that work anywhere, listed on `?`. */
const GLOBAL_SHORTCUTS: Omit<Shortcut, 'run'>[] = [
  { key: '/', description: 'поиск в библиотеке' },
  { key: 'u', description: 'загрузить файлы' },
  { key: 'm', description: 'вкладка «Модели»' },
  { key: 'a', description: 'вкладка «Анимации»' },
  { key: ' ', description: 'во вьюере — играть / пауза' },
  { key: 'r', description: 'во вьюере — вернуть камеру' },
  { key: 'f', description: 'во вьюере — во весь экран' },
  { key: 'w', description: 'во вьюере — каркас' },
  { key: 'g', description: 'во вьюере — силуэт 1.7 м' },
  { key: 'Escape', description: 'снять выделение, закрыть окно' },
  { key: '?', description: 'этот список' },
];

function Shell() {
  const [helpOpen, setHelpOpen] = useState(false);
  useFollowPlatform();

  const shortcuts = useMemo<Shortcut[]>(
    () => [{ key: '?', description: 'список клавиш', run: () => setHelpOpen(true) }],
    [],
  );
  useShortcuts(shortcuts);

  return (
    <>
      <a href="#main" className="skip-link">
        К содержимому
      </a>

      <Header />

      <ErrorBoundary label="Экран">
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/rigs" element={<Rigs />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/models/:id" element={<EntityDetail kind="models" />} />
          <Route path="/animations/:id" element={<EntityDetail kind="animations" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ErrorBoundary>

      <ShortcutHelp
        open={helpOpen}
        shortcuts={GLOBAL_SHORTCUTS.map((shortcut) => ({ ...shortcut, run: () => undefined }))}
        onClose={() => setHelpOpen(false)}
      />
    </>
  );
}

export function App() {
  const { user, loading } = useAuth();

  // Without this the login form flashes on every reload before Firebase has
  // restored the session.
  if (loading) {
    return (
      <main className="page">
        <div className="grid">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card-item skeleton" aria-hidden />
          ))}
        </div>
      </main>
    );
  }

  if (!user) return <Login />;

  return (
    <BrowserRouter>
      <Shell />
    </BrowserRouter>
  );
}
