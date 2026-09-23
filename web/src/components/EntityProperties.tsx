import { useEffect, useState } from 'react';

import {
  CAPABILITY_REGISTRY,
  selectableCapabilities,
  type AnimationCategory,
  type AnimationDoc,
  type EntityKind,
  type ModelDoc,
  type RigDoc,
} from '@holo/shared';

import { saveEntity } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';
import { useAnimations } from '../lib/entities';

const CATEGORY_LABELS: Record<AnimationCategory, string> = {
  idle: 'покой',
  locomotion: 'перемещение',
  pose: 'поза',
  gesture: 'жест',
  interaction: 'взаимодействие',
};

/**
 * 06 §6.1 — rig selector, capabilities, default animation for a model;
 * command, category and loop for an animation.
 *
 * Saving goes through a callable rather than a direct write, because
 * `capabilities` is a closed registry the server checks (03 §3.6) and a
 * malformed `command` must be refused where it is typed.
 */
export function EntityProperties({
  kind,
  entity,
  rigs,
}: {
  kind: EntityKind;
  entity: ModelDoc | AnimationDoc;
  rigs: RigDoc[];
}) {
  const model = entity as ModelDoc;
  const animation = entity as AnimationDoc;
  const animations = useAnimations() ?? [];
  const toast = useToast();

  const [name, setName] = useState(entity.name);
  const [rigId, setRigId] = useState(entity.rigId ?? '');
  const [capabilities, setCapabilities] = useState<string[]>(model.capabilities ?? []);
  const [defaultAnimationId, setDefaultAnimationId] = useState(model.defaultAnimationId ?? '');
  const [tags, setTags] = useState((model.tags ?? []).join(', '));
  const [command, setCommand] = useState(animation.command ?? '');
  const [category, setCategory] = useState<AnimationCategory>(animation.category ?? 'pose');
  const [loop, setLoop] = useState(animation.loop ?? false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // The record is a live snapshot; a change from the converter or another tab
  // should not be overwritten by a stale form.
  useEffect(() => {
    setName(entity.name);
    setRigId(entity.rigId ?? '');
    setCapabilities(model.capabilities ?? []);
    setDefaultAnimationId(model.defaultAnimationId ?? '');
    setTags((model.tags ?? []).join(', '));
    setCommand(animation.command ?? '');
    setCategory(animation.category ?? 'pose');
    setLoop(animation.loop ?? false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.id, entity.updatedAt]);

  const compatibleAnimations = animations.filter(
    (a) => a.rigId === rigId && a.status !== 'draft',
  );

  const dirty =
    name !== entity.name ||
    rigId !== (entity.rigId ?? '') ||
    (kind === 'models' &&
      (JSON.stringify(capabilities) !== JSON.stringify(model.capabilities ?? []) ||
        defaultAnimationId !== (model.defaultAnimationId ?? '') ||
        tags !== (model.tags ?? []).join(', '))) ||
    (kind === 'animations' &&
      (command !== (animation.command ?? '') ||
        category !== animation.category ||
        loop !== animation.loop));

  async function submit() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveEntity({
        kind,
        entityId: entity.id,
        name,
        rigId: rigId === '' ? null : rigId,
        ...(kind === 'models'
          ? {
              capabilities,
              defaultAnimationId: defaultAnimationId === '' ? null : defaultAnimationId,
              tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
            }
          : { command, category, loop }),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (caught) {
      setError(describeCallableError(caught));
      toast.error(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="properties">
      <h3>Свойства</h3>

      <div className="form-grid">
        <label htmlFor="p-name">Название</label>
        <input id="p-name" value={name} onChange={(e) => setName(e.target.value)} />

        <label htmlFor="p-rig">Риг</label>
        <div>
          <select id="p-rig" value={rigId} onChange={(e) => setRigId(e.target.value)}>
            <option value="">не выбран</option>
            {rigs.map((rig) => (
              <option key={rig.id} value={rig.id}>
                {rig.name} · {rig.boneNames.length} костей
              </option>
            ))}
          </select>
          <div className="hint">
            Анимация играет только на модели с тем же ригом — совместимость по именам костей.
          </div>
        </div>

        {kind === 'animations' && (
          <>
            <label htmlFor="p-command">Команда</label>
            <div>
              <input
                id="p-command"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="sit_down"
                className={command !== '' && !/^[a-z][a-z0-9_]{1,40}$/.test(command) ? 'invalid' : ''}
              />
              <div className="hint">
                Стабильный ключ, по которому приложение находит анимацию. Название меняется,
                команда — нет.
              </div>
            </div>

            <label htmlFor="p-category">Категория</label>
            <select
              id="p-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as AnimationCategory)}
            >
              {(Object.keys(CATEGORY_LABELS) as AnimationCategory[]).map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABELS[value]}
                </option>
              ))}
            </select>

            <label htmlFor="p-loop">Зациклена</label>
            <div>
              <label className="choice">
                <input
                  id="p-loop"
                  type="checkbox"
                  checked={loop}
                  onChange={(e) => setLoop(e.target.checked)}
                />
                играть по кругу
              </label>
            </div>
          </>
        )}

        {kind === 'models' && (
          <>
            <label>Возможности</label>
            <div>
              {selectableCapabilities().map((capability) => (
                <label key={capability.id} className="choice block">
                  <input
                    type="checkbox"
                    checked={capabilities.includes(capability.id)}
                    onChange={(e) =>
                      setCapabilities(
                        e.target.checked
                          ? [...capabilities, capability.id]
                          : capabilities.filter((id) => id !== capability.id),
                      )
                    }
                  />
                  <code>{capability.id}</code>
                  <span className="muted small"> — {capability.description}</span>
                </label>
              ))}
              <div className="hint">
                Закрытый список из {CAPABILITY_REGISTRY.length}: приложение проверяет вхождение,
                неизвестные значения игнорирует.
              </div>
            </div>

            <label htmlFor="p-default">Анимация по умолчанию</label>
            <div>
              <select
                id="p-default"
                value={defaultAnimationId}
                onChange={(e) => setDefaultAnimationId(e.target.value)}
                disabled={rigId === ''}
              >
                <option value="">нет</option>
                {compatibleAnimations.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.command})
                  </option>
                ))}
              </select>
              <div className="hint">
                {rigId === ''
                  ? 'Сначала выберите риг.'
                  : compatibleAnimations.length === 0
                    ? 'Опубликованных анимаций на этом риге пока нет.'
                    : 'Что играть сразу после размещения.'}
              </div>
            </div>

            <label htmlFor="p-tags">Теги</label>
            <input
              id="p-tags"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="через запятую"
            />
          </>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      <div className="row">
        <button type="button" onClick={() => void submit()} disabled={busy || !dirty}>
          {busy ? 'Сохранение…' : saved ? 'Сохранено ✓' : 'Сохранить'}
        </button>
        {dirty && !busy && <span className="muted small">есть несохранённые изменения</span>}
      </div>
    </section>
  );
}
