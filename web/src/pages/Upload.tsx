import { useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import type { EntityKind } from '@holo/shared';

import { useRigs } from '../lib/entities';
import { ACCEPTED_EXTENSIONS, createDraftAndUpload, describeFileProblem } from '../lib/upload';

/** 06 §6.1 — drag and drop, choose type, optional rig, then the detail screen. */
export function Upload() {
  const navigate = useNavigate();
  const rigs = useRigs();
  const inputRef = useRef<HTMLInputElement>(null);

  const [kind, setKind] = useState<EntityKind>('models');
  const [name, setName] = useState('');
  const [rigId, setRigId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  function chooseFile(next: File | null) {
    setError(null);
    if (!next) {
      setFile(null);
      return;
    }
    const problem = describeFileProblem(next);
    if (problem) {
      setError(problem);
      setFile(null);
      return;
    }
    setFile(next);
    // The file name is almost always the right name; it stays editable.
    if (name === '') setName(next.name.replace(/\.[^.]+$/, ''));
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files[0] ?? null);
  }

  async function submit() {
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      const { entityId } = await createDraftAndUpload({
        kind,
        name: name.trim() || file.name,
        rigId: rigId === '' ? null : rigId,
        file,
        onProgress: setProgress,
      });
      navigate(`/${kind}/${entityId}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setProgress(null);
    }
  }

  const busy = progress !== null;

  return (
    <main className="page narrow">
      <h2>Загрузка</h2>

      <div className="field">
        <span className="label">Тип</span>
        <div className="row">
          <label className="choice">
            <input
              type="radio"
              checked={kind === 'models'}
              onChange={() => setKind('models')}
              disabled={busy}
            />
            Модель
          </label>
          <label className="choice">
            <input
              type="radio"
              checked={kind === 'animations'}
              onChange={() => setKind('animations')}
              disabled={busy}
            />
            Анимация
          </label>
        </div>
      </div>

      <div
        className={dragging ? 'dropzone dragging' : 'dropzone'}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
      >
        {file ? (
          <>
            <strong>{file.name}</strong>
            <span className="muted small">{(file.size / 1024 / 1024).toFixed(1)} МБ</span>
          </>
        ) : (
          <>
            <strong>Перетащите файл сюда</strong>
            <span className="muted small">
              {ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(' · ')}
            </span>
            <span className="muted small">
              .zip — модель вместе с внешними текстурами
            </span>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(',')}
          onChange={(e) => chooseFile(e.target.files?.[0] ?? null)}
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="name">
          Название
        </label>
        <input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
          placeholder="Ирис"
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="rig">
          Риг <span className="muted small">— можно выбрать позже</span>
        </label>
        <select id="rig" value={rigId} onChange={(e) => setRigId(e.target.value)} disabled={busy}>
          <option value="">не выбран</option>
          {(rigs ?? []).map((rig) => (
            <option key={rig.id} value={rig.id}>
              {rig.name} ({rig.boneNames.length} костей)
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {busy && (
        <div className="progress" aria-label="Загрузка">
          <div className="progress-bar" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
        </div>
      )}

      <button type="button" onClick={() => void submit()} disabled={!file || busy}>
        {busy ? `Загрузка ${Math.round((progress ?? 0) * 100)}%` : 'Загрузить'}
      </button>
    </main>
  );
}
