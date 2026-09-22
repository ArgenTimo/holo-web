import { useState } from 'react';

import { parseBoneList, type RigDoc } from '@holo/shared';

import { describeCallableError, saveRig } from '../lib/callables';
import { useRigs } from '../lib/entities';
import { boneNamesFromGlb } from '../viewer/bone-import';

/**
 * 06 §6.1 — list, create, edit the bone list.
 *
 * Bone names can be pasted one per line, or read out of a GLB: typing
 * fifty-eight names by hand is how a rig ends up disagreeing with the models
 * that use it, and that disagreement is silent at runtime (04 §4.6).
 */
export function Rigs() {
  const rigs = useRigs();
  const [editing, setEditing] = useState<RigDoc | 'new' | null>(null);

  return (
    <main className="page">
      <div className="row wrap toolbar">
        <h2>Риги</h2>
        <span className="spacer" />
        <button type="button" onClick={() => setEditing('new')}>
          Создать риг
        </button>
      </div>

      {editing && (
        <RigEditor
          rig={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}

      {rigs === null && <p className="muted">Загрузка…</p>}
      {rigs?.length === 0 && <p className="muted">Ригов пока нет.</p>}

      <div className="grid">
        {(rigs ?? []).map((rig) => (
          <button
            key={rig.id}
            type="button"
            className="card-item"
            onClick={() => setEditing(rig)}
          >
            <div className="card-title">
              <strong>{rig.name}</strong>
              <span className="muted small">{rig.boneNames.length} костей</span>
            </div>
            <div className="muted small">
              корень: <code>{rig.rootBone}</code>
            </div>
            <div className="muted small">
              <code>{rig.id}</code>
            </div>
          </button>
        ))}
      </div>
    </main>
  );
}

function RigEditor({ rig, onClose }: { rig: RigDoc | null; onClose(): void }) {
  const [name, setName] = useState(rig?.name ?? '');
  const [description, setDescription] = useState(rig?.description ?? '');
  const [bonesText, setBonesText] = useState((rig?.boneNames ?? []).join('\n'));
  const [rootBone, setRootBone] = useState(rig?.rootBone ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const bones = parseBoneList(bonesText);

  async function importFromGlb(file: File | null) {
    if (!file) return;
    setError(null);
    try {
      const imported = await boneNamesFromGlb(file);
      if (imported.length === 0) {
        setError('В файле нет скелета — костей не найдено.');
        return;
      }
      setBonesText(imported.join('\n'));
      if (rootBone === '') setRootBone(imported[0] as string);
      setNotice(`Импортировано костей: ${imported.length}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await saveRig({
        ...(rig ? { rigId: rig.id } : {}),
        name,
        description,
        boneNames: bones,
        rootBone,
      });
      if (result.data.warns.length > 0) {
        setNotice(
          'Сохранено. Черновики, которые перестанут проходить проверку: ' +
            result.data.warns.map((w) => `${w.name} (${w.bones.join(', ')})`).join('; '),
        );
      } else {
        onClose();
      }
    } catch (caught) {
      setError(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: 18 }}>
      <h3>{rig ? `Риг «${rig.name}»` : 'Новый риг'}</h3>

      <div className="field">
        <label className="label" htmlFor="rig-name">
          Название
        </label>
        <input id="rig-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>

      <div className="field">
        <label className="label" htmlFor="rig-desc">
          Описание
        </label>
        <input id="rig-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div className="field">
        <label className="label" htmlFor="rig-bones">
          Кости — по одной в строке ({bones.length})
        </label>
        <textarea
          id="rig-bones"
          rows={10}
          value={bonesText}
          onChange={(e) => setBonesText(e.target.value)}
          placeholder={'Hips\nSpine\nChest\nNeck\nHead'}
        />
        <label className="button-link file-label">
          Импортировать из GLB
          <input
            type="file"
            accept=".glb,.gltf"
            hidden
            onChange={(e) => void importFromGlb(e.target.files?.[0] ?? null)}
          />
        </label>
      </div>

      <div className="field">
        <label className="label" htmlFor="rig-root">
          Корневая кость
        </label>
        <select id="rig-root" value={rootBone} onChange={(e) => setRootBone(e.target.value)}>
          <option value="">не выбрана</option>
          {bones.map((bone) => (
            <option key={bone} value={bone}>
              {bone}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="error">{error}</p>}
      {notice && <p className="muted small">{notice}</p>}

      <div className="row">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || name.trim() === '' || bones.length === 0 || rootBone === ''}
        >
          {busy ? 'Сохранение…' : 'Сохранить'}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </div>
  );
}
