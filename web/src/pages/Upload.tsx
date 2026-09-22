import { useCallback, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { commandFromClipName, type EntityKind } from '@holo/shared';

import { useRigs } from '../lib/entities';
import { useToast } from '../lib/toast';
import { ACCEPTED_EXTENSIONS, createDraftAndUpload, describeFileProblem, extensionOf } from '../lib/upload';

type ItemState = 'ready' | 'uploading' | 'done' | 'failed';

interface QueueItem {
  id: string;
  file: File;
  name: string;
  kind: EntityKind;
  state: ItemState;
  progress: number;
  problem: string | null;
  entityId?: string;
}

let nextId = 1;

/**
 * 06 §6.1 — drag and drop, choose type, optional rig.
 *
 * A queue rather than one file at a time: an artist hands over a folder, and
 * uploading twenty models through a form that resets after each one is the
 * kind of thing that makes people stop using the tool.
 */
export function Upload() {
  const navigate = useNavigate();
  const toast = useToast();
  const rigs = useRigs();
  const inputRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<QueueItem[]>([]);
  const [rigId, setRigId] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const add = useCallback((files: FileList | File[] | null) => {
    if (!files) return;
    const added: QueueItem[] = [];
    for (const file of Array.from(files)) {
      const problem = describeFileProblem(file);
      added.push({
        id: `item-${nextId++}`,
        file,
        // The file name is almost always the right name; it stays editable.
        name: file.name.replace(/\.[^.]+$/, ''),
        // An animation is usually named like one; the operator can change it.
        kind: /anim|clip|pose|idle|walk|run|sit/i.test(file.name) ? 'animations' : 'models',
        state: problem ? 'failed' : 'ready',
        progress: 0,
        problem,
      });
    }
    setItems((current) => [...current, ...added]);
  }, []);

  function patch(id: string, change: Partial<QueueItem>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)));
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    add(event.dataTransfer.files);
  }

  async function uploadAll() {
    setBusy(true);
    const pending = items.filter((item) => item.state === 'ready');

    for (const item of pending) {
      patch(item.id, { state: 'uploading', progress: 0 });
      try {
        const { entityId } = await createDraftAndUpload({
          kind: item.kind,
          name: item.name.trim() || item.file.name,
          rigId: rigId === '' ? null : rigId,
          file: item.file,
          onProgress: (fraction) => patch(item.id, { progress: fraction }),
        });
        patch(item.id, { state: 'done', progress: 1, entityId });
      } catch (caught) {
        patch(item.id, {
          state: 'failed',
          problem: caught instanceof Error ? caught.message : String(caught),
        });
      }
    }

    setBusy(false);

    const done = items.filter((item) => item.state !== 'failed').length;
    if (done > 0) {
      toast.success(
        `Загружено: ${pending.length}. Конвертация идёт в фоне — статус виден в библиотеке.`,
      );
    }
  }

  const ready = items.filter((item) => item.state === 'ready');
  const finished = items.filter((item) => item.state === 'done');

  return (
    <main className="page narrow">
      <h2>Загрузка</h2>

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
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
      >
        <strong>Перетащите файлы сюда</strong>
        <span className="muted small">{ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(' · ')}</span>
        <span className="muted small">
          <code>.zip</code> — модель вместе с внешними текстурами
        </span>
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept={ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(',')}
          onChange={(e) => add(e.target.files)}
        />
      </div>

      <div className="field">
        <label className="label" htmlFor="rig">
          Риг для всех файлов <span className="muted small">— можно выбрать позже</span>
        </label>
        <select id="rig" value={rigId} onChange={(e) => setRigId(e.target.value)} disabled={busy}>
          <option value="">не выбран</option>
          {(rigs ?? []).map((rig) => (
            <option key={rig.id} value={rig.id}>
              {rig.name} · {rig.boneNames.length} костей
            </option>
          ))}
        </select>
      </div>

      {items.length > 0 && (
        <table className="queue">
          <thead>
            <tr>
              <th>Файл</th>
              <th>Название</th>
              <th>Тип</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className={item.state === 'failed' ? 'row-failed' : undefined}>
                <td>
                  <div className="mono small">{item.file.name}</div>
                  <div className="muted small">
                    .{extensionOf(item.file.name)} · {(item.file.size / 1024 / 1024).toFixed(1)} МБ
                  </div>
                  {item.problem && <div className="error small">{item.problem}</div>}
                </td>
                <td>
                  <input
                    value={item.name}
                    onChange={(e) => patch(item.id, { name: e.target.value })}
                    disabled={item.state !== 'ready'}
                    aria-label={`Название для ${item.file.name}`}
                  />
                </td>
                <td>
                  <select
                    value={item.kind}
                    onChange={(e) => patch(item.id, { kind: e.target.value as EntityKind })}
                    disabled={item.state !== 'ready'}
                    aria-label={`Тип для ${item.file.name}`}
                  >
                    <option value="models">модель</option>
                    <option value="animations">анимация</option>
                  </select>
                </td>
                <td className="queue-state">
                  {item.state === 'ready' && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => setItems((c) => c.filter((i) => i.id !== item.id))}
                    >
                      убрать
                    </button>
                  )}
                  {item.state === 'uploading' && (
                    <div className="progress">
                      <div
                        className="progress-bar"
                        style={{ width: `${Math.round(item.progress * 100)}%` }}
                      />
                    </div>
                  )}
                  {item.state === 'done' && item.entityId && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => navigate(`/${item.kind}/${item.entityId}`)}
                    >
                      открыть →
                    </button>
                  )}
                  {item.state === 'failed' && <span className="danger small">не принят</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="row wrap">
        <button type="button" onClick={() => void uploadAll()} disabled={busy || ready.length === 0}>
          {busy ? 'Загрузка…' : `Загрузить${ready.length > 1 ? ` (${ready.length})` : ''}`}
        </button>

        {finished.length > 0 && !busy && (
          <button type="button" className="secondary" onClick={() => navigate('/')}>
            В библиотеку
          </button>
        )}

        {items.length > 0 && !busy && (
          <button type="button" className="link" onClick={() => setItems([])}>
            очистить список
          </button>
        )}
      </div>

      <p className="hint">
        Имя файла подставляется как название, а слова вроде <code>idle</code> или{' '}
        <code>walk</code> — как подсказка, что это анимация. И то и другое можно поправить здесь же.
        Команду для анимации задаёте на её карточке, либо она выводится из имени клипа
        ({commandFromClipName('Sit_Down')} из <code>Sit_Down</code>).
      </p>
    </main>
  );
}
