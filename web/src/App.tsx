import { Header } from './Header';
import { useAuth } from './lib/auth';
import { Library } from './pages/Library';
import { Login } from './pages/Login';

export function App() {
  const { user, loading } = useAuth();

  // Without this the login form flashes on every reload before Firebase has
  // restored the session.
  if (loading) return <main className="page muted">Загрузка…</main>;

  if (!user) return <Login />;

  return (
    <>
      <Header />
      <Library />
    </>
  );
}
