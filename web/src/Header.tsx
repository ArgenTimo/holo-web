import { useState } from 'react';
import { NavLink } from 'react-router-dom';

import { useAuth } from './lib/auth';
import { useCatalogVersion } from './lib/catalog-version';
import { OUTPUT_FORMATS, PUBLIC_BASE_URL, publicBaseUrlIsUnreachable } from './lib/config';
import { countJobs, useActiveJobs } from './lib/jobs';

/**
 * 06 §6.4 — the operator must always be able to see what the phone will see,
 * and whether anything is still being converted.
 */
export function Header() {
  const { user, signOutOperator } = useAuth();
  const catalogVersion = useCatalogVersion(user !== null);
  const jobs = useActiveJobs(user !== null);
  const counts = countJobs(jobs);
  const [copied, setCopied] = useState(false);

  async function copyBaseUrl() {
    try {
      await navigator.clipboard.writeText(PUBLIC_BASE_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access needs a secure context; over plain HTTP on a LAN
      // address it is unavailable. The address is selectable text anyway.
      setCopied(false);
    }
  }

  return (
    <header className="header">
      <NavLink to="/" className="brand">
        holo-web
      </NavLink>

      <nav className="nav">
        <NavLink to="/" end>
          Библиотека
        </NavLink>
        <NavLink to="/rigs">Риги</NavLink>
        <NavLink to="/upload" className="nav-cta">
          Загрузить
        </NavLink>
      </nav>

      <span className="spacer" />

      {counts.total > 0 && (
        <NavLink to="/" className={counts.failed > 0 ? 'pill danger' : 'pill busy'}>
          {counts.running > 0 && <span className="spinner" aria-hidden />}
          {[
            counts.running > 0 ? `конвертация ${counts.running}` : null,
            counts.queued > 0 ? `в очереди ${counts.queued}` : null,
            counts.failed > 0 ? `ошибок ${counts.failed}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </NavLink>
      )}

      <span className="pill" title="То, по чему телефон узнаёт об изменениях каталога">
        каталог&nbsp;v{catalogVersion ?? '—'}
      </span>

      <span className="pill" title="Форматы, которые получает телефон">
        {OUTPUT_FORMATS.join(' · ')}
      </span>

      <span
        className={publicBaseUrlIsUnreachable ? 'pill danger' : 'pill'}
        title="Адрес, который нужно открыть на телефоне"
      >
        <code>{PUBLIC_BASE_URL || 'PUBLIC_BASE_URL не задан'}</code>
        <button type="button" className="link" onClick={copyBaseUrl}>
          {copied ? '✓' : 'копировать'}
        </button>
      </span>

      {publicBaseUrlIsUnreachable && (
        <span className="danger small" role="alert">
          Телефон не откроет этот адрес — выполните <code>npm run lan-ip</code>
        </span>
      )}

      <span className="muted small">{user?.email}</span>
      <button type="button" className="link" onClick={() => void signOutOperator()}>
        Выйти
      </button>
    </header>
  );
}
