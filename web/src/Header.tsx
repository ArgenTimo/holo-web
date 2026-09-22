import { useState } from 'react';

import { useAuth } from './lib/auth';
import { useCatalogVersion } from './lib/catalog-version';
import { OUTPUT_FORMATS, PUBLIC_BASE_URL, publicBaseUrlIsUnreachable } from './lib/config';

/**
 * 06 §6.4 — the operator must always be able to see what the phone will see.
 */
export function Header() {
  const { user, signOutOperator } = useAuth();
  const catalogVersion = useCatalogVersion(user !== null);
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
      <strong>holo-web</strong>

      <nav className="row">
        <a href="/">Библиотека</a>
        <a href="/rigs">Риги</a>
        <a href="/upload">Загрузка</a>
      </nav>

      <span className="pill" title="Версия каталога — единственное, по чему телефон узнаёт об изменениях">
        каталог v{catalogVersion ?? '—'}
      </span>

      <span className="pill" title="Форматы, которые получает телефон (11 §11.4)">
        {OUTPUT_FORMATS.join(', ')}
      </span>

      <span className={publicBaseUrlIsUnreachable ? 'pill danger' : 'pill'}>
        <code>{PUBLIC_BASE_URL || 'PUBLIC_BASE_URL не задан'}</code>
        <button type="button" className="link" onClick={copyBaseUrl}>
          {copied ? 'скопировано' : 'копировать'}
        </button>
      </span>

      {publicBaseUrlIsUnreachable && (
        <span className="danger small" role="alert">
          Телефон не откроет этот адрес. Выполните <code>npm run lan-ip</code>.
        </span>
      )}

      <span className="spacer" />
      <span className="muted small">{user?.email}</span>
      <button type="button" className="link" onClick={() => void signOutOperator()}>
        Выйти
      </button>
    </header>
  );
}
