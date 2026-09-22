import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { Header } from './Header';
import { useAuth } from './lib/auth';
import { EntityDetail } from './pages/EntityDetail';
import { Library } from './pages/Library';
import { Login } from './pages/Login';
import { Rigs } from './pages/Rigs';
import { Upload } from './pages/Upload';

export function App() {
  const { user, loading } = useAuth();

  // Without this the login form flashes on every reload before Firebase has
  // restored the session.
  if (loading) return <main className="page muted">Загрузка…</main>;

  if (!user) return <Login />;

  return (
    <BrowserRouter>
      <Header />
      <Routes>
        <Route path="/" element={<Library />} />
        <Route path="/upload" element={<Upload />} />
        <Route path="/rigs" element={<Rigs />} />
        <Route path="/models/:id" element={<EntityDetail kind="models" />} />
        <Route path="/animations/:id" element={<EntityDetail kind="animations" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
