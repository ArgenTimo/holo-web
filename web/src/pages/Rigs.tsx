import { useMemo, useState } from 'react';

import { parseBoneList, type AnimationDoc, type ModelDoc, type RigDoc } from '@holo/shared';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { saveRig } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useAnimations, useModels, useRigs } from '../lib/entities';
import { useToast } from '../lib/toast';
import { boneNamesFromGlb } from '../viewer/bone-import';

/**
 * 06 §6.1 — list of rigs, create, edit the bone list.
 *
 * A rig is the thing everything else is judged against, so the screen leads
 * with who uses it: editing a bone list with three published models on it is a
 * different act from editing one nothing references, and 04 §4.6 refuses the
 * first outright.
 */
export function Rigs() {
  const rigs = useRigs();
  const models = useModels() ?? [];
  const animations = useAnimations() ?? [];
  const [editing, setEditing] = useState<RigDoc | 'new' | null>(null);

  const usage = useMemo(() => {
    const byRig = new Map<string, { models: ModelDoc[]; animations: AnimationDoc[] }>();
    const bucket = (rigId: string) => {
      if (!byRig.has(rigId)) byRig.set(rigId, { models: [], animations: [] });
      return byRig.get(rigId) as { models: ModelDoc[]; animations: AnimationDoc[] };
    };
    for (const model of models) if (model.rigId) bucket(model.rigId).models.push(model);
    for (const animation of animations) {
      if (animation.rigId) bucket(animation.rigId).animations.push(animation);
    }
    return byRig;
  }, [models, animations]);

  return (
    <main className="page">
      <div className="row wrap toolbar">
        <h2>Риги</h2>
        <span className="muted small">
          Скелет, по именам костей которого сходятся модели и анимации
        </span>
        <span className="spacer" />
        <button type="button" onClick={() => setEditing('new')}>
          Создать риг
        </button>
      </div>

      {editing && (
        <RigEditor
          key={editing === 'new' ? 'new' : editing.id}
          rig={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      {rigs === null && <p className="muted">Загрузка…</p>}

      {rigs?.length === 0 && (
        <div className="empty">
          <p>Ригов пока нет.</p>
          <p className="muted small">
            Создайте риг и импортируйте кости прямо из GLB — набирать пятьдесят восемь имён руками
            и есть тот способ, которым риг расходится с моделями.
          </p>
          <button type="button" onClick={() => setEditing('new')}>
            Создать риг
          </button>
        </div>
      )}

      <div className="rig-list">
        {(rigs ?? []).map((rig) => {
          const used = usage.get(rig.id) ?? { models: [], animations: [] };
          const published =
            used.models.filter((m) => m.status === 'published').length +
            used.animations.filter((a) => a.status === 'published').length;

          return (
            <div key={rig.id} className="rig-row">
              <div className="rig-main">
                <div className="row wrap">
                  <strong>{rig.name}</strong>
                  <span className="badge">{rig.boneNames.length} костей</span>
                  {rig.status === 'deprecated' && <span className="badge badge-warn">устарел</span>}
                </div>
                {rig.description && <div className="muted small">{rig.description}</div>}
                <div className="muted small">
                  корень <code>{rig.rootBone}</code> · <code>{rig.id}</code>
                </div>
                <div className="muted small">
                  моделей {used.models.length} · анимаций {used.animations.length}
                  {published > 0 && (
                    <>
                      {' · '}
                      <span className="danger">опубликовано {published}</span>
                    </>
                  )}
                </div>
              </div>

              <details className="rig-bones">
                <summary>Кости</summary>
                <ol className="bone-list">
                  {rig.boneNames.map((bone) => (
                    <li key={bone}>
                      <code>{bone}</code>
                    </li>
                  ))}
                </ol>
              </details>

              <button type="button" className="secondary" onClick={() => setEditing(rig)}>
                Изменить
              </button>
            </div>
          );
        })}
      </div>
    </main>
  );
}

function RigEditor({ rig, onClose }: { rig: RigDoc | null; onClose(): void }) {
  const toast = useToast();
  const [name, setName] = useState(rig?.name ?? '');
  const [description, setDescription] = useState(rig?.description ?? '');
  const [bonesText, setBonesText] = useState((rig?.boneNames ?? []).join('\n'));
  const [rootBone, setRootBone] = useState(rig?.rootBone ?? '');
  const [busy, setBusy] = useState(false);
  const [breaks, setBreaks] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const models = useModels();
  // Converted models, whose bones the service already knows: a Rigify
  // character has hundreds, and exporting a .glb just to read them back is
  // the step this saves.
  const withBones = (models ?? []).filter((model) => (model.metadata?.boneNames.length ?? 0) > 0);

  const bones = parseBoneList(bonesText);
  const changedBones = rig ? JSON.stringify(bones) !== JSON.stringify(rig.boneNames) : true;
  const removed = rig ? rig.boneNames.filter((bone) => !bones.includes(bone)) : [];
  const added = rig ? bones.filter((bone) => !rig.boneNames.includes(bone)) : [];

  function applyBones(imported: string[], from: string) {
    setBonesText(imported.join('\n'));
    if (rootBone === '' || !imported.includes(rootBone)) setRootBone(likelyRoot(imported));
    toast.success(`Импортировано костей из «${from}»: ${imported.length}.`);
  }

  function importFromModel(modelId: string) {
    const model = withBones.find((candidate) => candidate.id === modelId);
    if (model?.metadata) applyBones(model.metadata.boneNames, model.name);
  }

  async function importFromGlb(file: File | null) {
    if (!file) return;
    try {
      const imported = await boneNamesFromGlb(file);
      if (imported.length === 0) {
        toast.error('В файле нет скелета — костей не найдено.');
        return;
      }
      applyBones(imported, file.name);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function submit() {
    setBusy(true);
    setBreaks(null);
    try {
      const result = await saveRig({
        ...(rig ? { rigId: rig.id } : {}),
        name,
        description,
        boneNames: bones,
        rootBone,
      });
      if (result.data.warns.length > 0) {
        toast.show(
          'Сохранено. Черновики, которые перестанут проходить проверку: ' +
            result.data.warns.map((w) => `${w.name} (${w.bones.join(', ')})`).join('; '),
        );
      } else {
        toast.success(rig ? 'Риг сохранён.' : 'Риг создан.');
      }
      setConfirming(false);
      onClose();
    } catch (caught) {
      // 04 §4.6 — refused with the list of what it would break.
      setBreaks(describeCallableError(caught));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  const valid = name.trim() !== '' && bones.length > 0 && rootBone !== '';

  return (
    <div className="panel editor">
      <h3>{rig ? `Риг «${rig.name}»` : 'Новый риг'}</h3>

      <div className="form-grid">
        <label htmlFor="rig-name">Название</label>
        <input id="rig-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />

        <label htmlFor="rig-desc">Описание</label>
        <input id="rig-desc" value={description} onChange={(e) => setDescription(e.target.value)} />

        <label htmlFor="rig-bones">Кости</label>
        <div>
          <textarea
            id="rig-bones"
            rows={10}
            value={bonesText}
            onChange={(e) => setBonesText(e.target.value)}
            placeholder={'Hips\nSpine\nChest\nNeck\nHead'}
            spellCheck={false}
          />
          <div className="row wrap">
            <label className="button-link file-label">
              Импортировать из GLB
              <input
                type="file"
                accept=".glb,.gltf"
                hidden
                onChange={(e) => void importFromGlb(e.target.files?.[0] ?? null)}
              />
            </label>
            {withBones.length > 0 && (
              <select
                aria-label="Взять кости из загруженной модели"
                value=""
                onChange={(e) => importFromModel(e.target.value)}
              >
                <option value="">из загруженной модели…</option>
                {withBones.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name} · {model.metadata?.boneNames.length} костей
                  </option>
                ))}
              </select>
            )}
            <span className="muted small">
              {bones.length} {bones.length === 1 ? 'кость' : 'костей'}, по одной в строке
            </span>
          </div>

          {rig && changedBones && (
            <div className="hint">
              {added.length > 0 && <>добавится {added.length}; </>}
              {removed.length > 0 && <>уберётся {removed.length}: {removed.slice(0, 6).join(', ')}</>}
              {added.length === 0 && removed.length === 0 && 'изменился порядок'}
            </div>
          )}
        </div>

        <label htmlFor="rig-root">Корневая кость</label>
        <select id="rig-root" value={rootBone} onChange={(e) => setRootBone(e.target.value)}>
          <option value="">не выбрана</option>
          {bones.map((bone) => (
            <option key={bone} value={bone}>
              {bone}
            </option>
          ))}
        </select>
      </div>

      {breaks && (
        <p className="error" role="alert">
          {breaks}
        </p>
      )}

      <div className="row">
        <button
          type="button"
          onClick={() => (rig && changedBones ? setConfirming(true) : void submit())}
          disabled={busy || !valid}
        >
          {busy ? 'Сохранение…' : 'Сохранить'}
        </button>
        <button type="button" className="secondary" onClick={onClose} disabled={busy}>
          Закрыть
        </button>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Изменить список костей"
        confirmLabel="Изменить"
        tone="danger"
        busy={busy}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        <p>
          Каждая модель и анимация на этом риге будет перепроверена.
        </p>
        <p className="muted small">
          Если изменение ломает уже опубликованную запись, оно будет отклонено — со списком того,
          что именно ломается. Черновики только пометятся.
        </p>
        {removed.length > 0 && (
          <p className="small">
            Уберётся: {removed.map((bone) => <code key={bone}>{bone} </code>)}
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}

/**
 * The root a rig most likely has. The bone list is in file order, which for a
 * Rigify rig starts with `MCH-foot_ik.parent.L` — never the root; `root` and
 * `Hips` are what the common rigs call it. Only a suggestion: the operator
 * picks the root in the select below the list.
 */
function likelyRoot(bones: readonly string[]): string {
  for (const name of ['root', 'hips', 'armature']) {
    const found = bones.find((bone) => bone.toLowerCase() === name);
    if (found) return found;
  }
  return bones[0] ?? '';
}
