import { useState } from 'react';
import { NavLink } from 'react-router-dom';

import { StudioSwitch } from './components/StudioSwitch';

import { LOCAL_NO_SIGN_IN, useAuth } from './lib/auth';
import { useCatalogVersion } from './lib/catalog-version';
import { OUTPUT_FORMATS, PUBLIC_BASE_URL, publicBaseUrlIsUnreachable } from './lib/config';
import { useConverterHealth } from './lib/converter-status';
import { useDismissedJobs } from './lib/dismissed-jobs';
import { countJobs, useActiveJobs } from './lib/jobs';

/**
 * 06 §6.4 — the operator must always be able to see what the phone will see,
 * and whether anything is still being converted.
 */
export function Header() {
  const { user, signOutOperator } = useAuth();
  const catalogVersion = useCatalogVersion(user !== null);
  const jobs = useActiveJobs(user !== null);
  const dismissed = useDismissedJobs();
  // A failure the operator has looked at no longer counts (Jobs.tsx).
  const counts = countJobs(jobs.filter((job) => job.status !== 'failed' || !dismissed.has(job.id)));
  const converter = useConverterHealth(user !== null);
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
        <small className="plat">holo-studio /</small> publishing-studio
      </NavLink>
      <StudioSwitch />

      {/* T6: the four actions are upload, view, check an animation on a model,
          publish. Upload is here; the other three are on a record's screen. */}
      <nav className="nav">
        <NavLink to="/" end>
          Библиотека
        </NavLink>
        <NavLink to="/jobs">Конвертация</NavLink>
        <NavLink to="/upload" className="nav-cta">
          Загрузить
        </NavLink>
      </nav>

      <span className="spacer" />

      {counts.total > 0 && (
        <NavLink to="/jobs" className={counts.failed > 0 ? 'pill danger' : 'pill busy'}>
          {counts.running > 0 && <span className="spinner" aria-hidden />}
          {[
            counts.running > 0 ? `конвертируется: ${counts.running}` : null,
            counts.queued > 0 ? `ждут очереди: ${counts.queued}` : null,
            counts.failed > 0 ? `не получилось: ${counts.failed}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </NavLink>
      )}

      {converter && converter.state !== 'ok' && (
        <span className="pill danger" role="alert" title={converter.message}>
          {converter.state === 'stale'
            ? 'Конвертер устарел — перезапустите npm run share'
            : 'Конвертер не работает — загрузки ждут'}
        </span>
      )}

      {publicBaseUrlIsUnreachable && (
        <span className="danger small" role="alert">
          Телефон не откроет адрес сервиса — выполните <code>npm run lan-ip</code>
        </span>
      )}

      <details className="header-menu">
        <summary>Телефон и настройки ▾</summary>
        <div className="header-menu-body">
          <div>
            <div className="muted small">Адрес для телефона</div>
            <code>{PUBLIC_BASE_URL || 'PUBLIC_BASE_URL не задан'}</code>{' '}
            <button type="button" className="link" onClick={copyBaseUrl}>
              {copied ? '✓' : 'копировать'}
            </button>
          </div>
          <div className="muted small" title="То, по чему телефон узнаёт об изменениях каталога">
            Каталог, версия {catalogVersion ?? '—'} · форматы {OUTPUT_FORMATS.join(', ')}
          </div>
          <NavLink to="/rigs">Риги — скелеты и их кости</NavLink>
          {!LOCAL_NO_SIGN_IN && (
            <div className="muted small">
              {user?.email}{' '}
              <button type="button" className="link" onClick={() => void signOutOperator()}>
                Выйти
              </button>
            </div>
          )}
        </div>
      </details>
    </header>
  );
}
