import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { AnimationDoc, ModelDoc } from '@holo/shared';

import { publish } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';
import { StatusBadge, ValidationBadge } from './Badges';

/**
 * The clips a model file carried, as the animation records the converter
 * made of them (11 §11.7). Each is its own entry: it plays on every model
 * with the same rig, and reaches the catalog when published — here, all the
 * ready ones at once.
 */
export function EmbeddedAnimations({
  model,
  animations,
}: {
  model: ModelDoc;
  animations: AnimationDoc[];
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const clipNames = model.metadata?.clipNames ?? [];

  if (clipNames.length === 0 && animations.length === 0) return null;

  const drafts = animations.filter((a) => a.status !== 'published' && a.validation.status !== 'pending');

  async function publishAll() {
    setBusy(true);
    const failed: string[] = [];
    let done = 0;
    for (const animation of drafts) {
      try {
        await publish({ kind: 'animations', entityId: animation.id });
        done += 1;
      } catch (caught) {
        failed.push(`${animation.name}: ${describeCallableError(caught)}`);
      }
    }
    setBusy(false);
    if (done > 0) toast.success(`Опубликовано анимаций: ${done}.`);
    if (failed.length > 0) toast.error(`Не опубликованы — ${failed.join('; ')}`);
  }

  return (
    <section id="embedded-animations">
      <h3>Анимации из этой модели · {animations.length}</h3>
      <p className="muted small">
        Клипы, встроенные в файл модели, сервис вынимает сам и делает отдельными анимациями на её
        риге. Их можно проиграть на любой модели с тем же скелетом — выбором «Проверить анимацию»
        выше, — и опубликовать в каталог.
      </p>
      {animations.length < clipNames.length && (
        <p className="muted small">
          Ещё извлекаются: {clipNames.length - animations.length} из {clipNames.length}.
        </p>
      )}
      <ul className="embedded-animations">
        {animations.map((animation) => (
          <li key={animation.id} className="row wrap">
            <Link to={`/animations/${animation.id}`}>{animation.name}</Link>
            <code className="muted small">{animation.command || 'команда не задана'}</code>
            <StatusBadge status={animation.status} />
            <ValidationBadge validation={animation.validation} hasSource />
          </li>
        ))}
      </ul>
      {drafts.length > 0 && (
        <button type="button" className="secondary" onClick={() => void publishAll()} disabled={busy}>
          {busy ? 'Публикую…' : `Опубликовать анимации (${drafts.length})`}
        </button>
      )}
    </section>
  );
}
