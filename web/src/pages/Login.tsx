import { useState, type FormEvent } from 'react';

import { describeAuthError, useAuth } from '../lib/auth';
import { useEmulatorReachability } from '../lib/reachability';

export function Login() {
  const { signIn } = useAuth();
  const reachability = useEmulatorReachability();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } catch (caught) {
      setError(describeAuthError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form className="card" onSubmit={onSubmit}>
        <h1>publishing-studio</h1>
        <p className="muted">Панель оператора</p>

        <label htmlFor="email">Почта</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />

        <label htmlFor="password">Пароль</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        {reachability.state === 'unreachable' && (
          <div className="warning" role="alert">
            <strong>Отсюда вход не получится.</strong>
            <div className="small">
              Браузер не достучался до эмулятора Auth на{' '}
              <code>
                {reachability.host}:{reachability.port}
              </code>
              . Панель оператора работает только с той машины, где запущен
              сервис, либо через частную сеть — см. <code>docs/12</code>.
              Через туннель, отдающий один порт, доступен только API.
            </div>
          </div>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || email === '' || password === '' || reachability.state === 'unreachable'}
        >
          {busy ? 'Вход…' : 'Войти'}
        </button>

        <p className="muted small">
          Учётная запись создаётся командой <code>npm run seed</code>.
        </p>
      </form>
    </main>
  );
}
