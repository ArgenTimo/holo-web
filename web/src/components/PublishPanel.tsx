import { useState } from 'react';

import {
  publishBlockers,
  type AnimationDoc,
  type EntityKind,
  type ModelDoc,
  type RuntimeFormat,
} from '@holo/shared';

import { describeCallableError, publish, unpublish } from '../lib/callables';
import { OUTPUT_FORMATS } from '../lib/config';

/**
 * 06 §6.3 — the publish flow.
 *
 * The button is disabled with every unmet requirement listed, not just the
 * first: the same list the server computes, from the same function, so the
 * operator is never told one thing and refused for another.
 */
export function PublishPanel({
  kind,
  entity,
}: {
  kind: EntityKind;
  entity: ModelDoc | AnimationDoc;
}) {
  const [confirming, setConfirming] = useState<'publish' | 'unpublish' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const blockers = publishBlockers({
    kind,
    files: entity.draftFiles,
    rigId: entity.rigId,
    validation: entity.validation,
    requiredFormats: OUTPUT_FORMATS as RuntimeFormat[],
    ...(kind === 'animations' ? { command: (entity as AnimationDoc).command } : {}),
    // Command uniqueness is decided server-side against published animations
    // on the rig; the client cannot see them all (03 §3.5).
    entityId: entity.id,
  });

  const nextVersion = entity.version === 0 ? 1 : entity.version;

  async function run(action: 'publish' | 'unpublish') {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      if (action === 'publish') {
        const response = await publish({ kind, entityId: entity.id });
        setResult(
          `Опубликовано: версия ${response.data.version}, версия каталога ${response.data.catalogVersion}. ` +
            'На телефоне появится после следующей синхронизации.',
        );
      } else {
        const response = await unpublish({ kind, entityId: entity.id });
        setResult(
          `Снято с публикации. Версия каталога ${response.data.catalogVersion}. ` +
            'Телефоны спрячут запись при следующей синхронизации; уже скачанные файлы продолжат работать.',
        );
      }
      setConfirming(null);
    } catch (caught) {
      setError(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3>Публикация</h3>

      {blockers.length > 0 && (
        <ul className="issues">
          {blockers.map((blocker, index) => (
            <li key={index} className="issue issue-error">
              {blocker.code && <code>{blocker.code}</code>} {blocker.message}
            </li>
          ))}
        </ul>
      )}

      {confirming === 'publish' && (
        <div className="panel">
          <p>
            Версия {entity.version} → {nextVersion} · файлов:{' '}
            {Object.keys(entity.draftFiles.outputs).length + (entity.draftFiles.thumbnail ? 1 : 0)}
          </p>
          <p className="muted small">
            Новая версия увеличится только если изменилось содержимое файлов. На телефоне появится
            после следующей синхронизации.
          </p>
          <div className="row">
            <button type="button" onClick={() => void run('publish')} disabled={busy}>
              {busy ? 'Публикую…' : 'Подтвердить публикацию'}
            </button>
            <button type="button" className="secondary" onClick={() => setConfirming(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}

      {confirming === 'unpublish' && (
        <div className="panel">
          <p>Телефоны спрячут запись при следующей синхронизации.</p>
          <p className="muted small">
            Опубликованные файлы не удаляются — телефон, который качает прямо сейчас, не сломается.
          </p>
          <div className="row">
            <button type="button" onClick={() => void run('unpublish')} disabled={busy}>
              {busy ? 'Снимаю…' : 'Подтвердить снятие'}
            </button>
            <button type="button" className="secondary" onClick={() => setConfirming(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}

      {confirming === null && (
        <div className="row wrap">
          <button
            type="button"
            onClick={() => setConfirming('publish')}
            disabled={blockers.length > 0}
            title={
              blockers.length > 0
                ? blockers.map((b) => b.message).join('\n')
                : 'Опубликовать текущий черновик'
            }
          >
            {entity.status === 'published' ? 'Опубликовать снова' : 'Опубликовать'}
          </button>

          {entity.status === 'published' && (
            <button type="button" className="secondary" onClick={() => setConfirming('unpublish')}>
              Снять с публикации
            </button>
          )}
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {result && <p className="muted">{result}</p>}
    </section>
  );
}
