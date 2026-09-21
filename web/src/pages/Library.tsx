import { OUTPUT_FORMATS } from '../lib/config';

/**
 * Placeholder until S3 fills it in. It exists now so that logging in leads
 * somewhere and the shell is the one the later stages extend.
 */
export function Library() {
  return (
    <main className="page">
      <h2>Библиотека</h2>
      <p className="muted">
        Модели и анимации появятся здесь на этапе S3 — загрузка и извлечение
        метаданных.
      </p>
      <p className="muted small">
        Выходные форматы: <code>{OUTPUT_FORMATS.join(', ')}</code>
      </p>
    </main>
  );
}
