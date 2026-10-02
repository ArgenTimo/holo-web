import { Fragment, useCallback, useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { commandFromClipName, groupModelFiles, isNestedArchive, type EntityKind } from '@holo/shared';

import { hashFile, recordsWithSource, type ExistingUpload } from '../lib/duplicates';
import { useRigs } from '../lib/entities';
import { useToast } from '../lib/toast';
import {
  ACCEPTED_EXTENSIONS,
  createDraftAndUpload,
  describeFileProblem,
  extensionOf,
  uploadArchiveAssets,
} from '../lib/upload';
import { listZipEntries } from '../lib/zip-listing';

type ItemState = 'ready' | 'uploading' | 'done' | 'failed' | 'duplicate';

/** One asset of an archive holding several (archive.ts). */
interface AssetChoice {
  key: string;
  name: string;
  kind: EntityKind;
  include: boolean;
  /** `fbx, gltf` — what the archive carries it as; the first is converted. */
  formats: string;
  folder: string;
  /** Already in the library: this asset of this very file (decision 0032). */
  existing?: ExistingUpload;
}

interface QueueItem {
  id: string;
  file: File;
  name: string;
  kind: EntityKind;
  state: ItemState;
  progress: number;
  problem: string | null;
  entityId?: string;
  /** Set for an archive with more than one asset: the operator picks. */
  assets?: AssetChoice[];
  /** What the page could tell about an archive without unpacking it. */
  note?: string;
  entityIds?: { kind: EntityKind; id: string; name: string }[];
  /** The file's SHA-256, once computed; `null` where the browser cannot. */
  hash?: string | null;
  /** The same file is already in the library, or earlier in this list. */
  existing?: ExistingUpload | { inList: string };
  checking?: boolean;
}

const ANIMATION_NAME = /anim|clip|pose|idle|walk|run|sit|dance/i;

/**
 * What a `.zip` holds, grouped by asset. A `.rar` or `.7z` cannot be listed in
 * the browser; the converter unpacks it and takes its only asset.
 */
async function inspectArchive(file: File): Promise<Partial<Pick<QueueItem, 'assets' | 'note' | 'problem'>>> {
  if (extensionOf(file.name) !== 'zip') {
    return { note: 'Архив распакуется на сервере; в нём должна быть одна модель.' };
  }
  let names: string[];
  try {
    names = await listZipEntries(file);
  } catch (caught) {
    return { problem: caught instanceof Error ? caught.message : String(caught) };
  }
  const groups = groupModelFiles(names);
  const nested = names.filter((name) => isNestedArchive(name));
  if (groups.length === 0 && nested.length === 0) {
    return { problem: 'В архиве нет модели: ни .fbx, .glb, .gltf, .blend, .usdz, .obj, ни архива внутри.' };
  }
  if (groups.length === 0) {
    return { note: `Внутри архив ${nested[0]?.split('/').pop()} — его разберёт сервер.` };
  }
  if (groups.length === 1) {
    const only = groups[0]!;
    return { note: `Модель: ${only.preferred.path.split('/').pop()}` };
  }
  return {
    note: `В архиве моделей: ${groups.length}. Отметьте, какие добавить.`,
    assets: groups.map((group) => ({
      key: group.key,
      name: group.name,
      kind: ANIMATION_NAME.test(group.name) ? 'animations' : 'models',
      include: !group.looksLikeAttachment,
      formats: [...new Set(group.files.map((f) => f.format))].join(', '),
      folder: group.preferred.path.split('/').slice(0, -1).join('/'),
    })),
  };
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
  const itemsRef = useRef(items);
  itemsRef.current = items;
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
        kind: ANIMATION_NAME.test(file.name) ? 'animations' : 'models',
        state: problem ? 'failed' : 'ready',
        progress: 0,
        problem,
      });
    }
    setItems((current) => [...current, ...added]);

    // Duplicates are looked for at once, so the list says so before «Загрузить».
    for (const item of added) {
      if (item.problem) continue;
      checks.current.set(item.id, checkDuplicate(item.id, item.file));
    }

    // An archive is looked into before it is sent (archive.ts).
    for (const item of added) {
      if (item.problem || !['zip', 'rar', '7z'].includes(extensionOf(item.file.name))) continue;
      void inspectArchive(item.file).then((found) =>
        setItems((current) =>
          current.map((existing) =>
            existing.id === item.id
              ? (pendingAssetMarks.current.get(item.id) ?? ((x: QueueItem) => x))({
                  ...existing,
                  ...found,
                  state: found.problem ? 'failed' : existing.state,
                })
              : existing,
          ),
        ),
      );
    }
  }, []);

  // Pending checks, awaited by «Загрузить».
  const checks = useRef(new Map<string, Promise<void>>());

  async function checkDuplicate(itemId: string, file: File): Promise<void> {
    setItems((current) => current.map((i) => (i.id === itemId ? { ...i, checking: true } : i)));
    let hash: string | null = null;
    let existing: ExistingUpload[] = [];
    try {
      hash = await hashFile(file);
      if (hash) existing = await recordsWithSource(hash);
    } catch (caught) {
      // The server checks too; a failed lookup must not block the upload.
      console.warn('[upload] проверка дублей не удалась', caught);
    }
    setItems((current) => {
      const earlier = hash ? current.find((i) => i.id !== itemId && i.hash === hash && i.state !== 'duplicate') : undefined;
      return current.map((item) => {
        if (item.id !== itemId) return item;
        const next: QueueItem = { ...item, hash, checking: false };
        if (item.state !== 'ready') return next;
        const whole = existing.find((e) => e.archiveEntry === null);
        if (whole) return { ...next, existing: whole, state: 'duplicate' };
        if (earlier && current.indexOf(earlier) < current.indexOf(item)) {
          return { ...next, existing: { inList: earlier.file.name }, state: 'duplicate' };
        }
        return next;
      });
    });
    // An archive's assets are matched once its listing is in (inspectArchive).
    if (existing.some((e) => e.archiveEntry !== null)) {
      const byEntry = new Map(existing.filter((e) => e.archiveEntry !== null).map((e) => [e.archiveEntry, e]));
      const mark = (item: QueueItem): QueueItem =>
        item.assets
          ? {
              ...item,
              assets: item.assets.map((a) => {
                const found = byEntry.get(a.key);
                return found ? { ...a, existing: found, include: false } : a;
              }),
            }
          : item;
      setItems((current) => current.map((item) => (item.id === itemId ? mark(item) : item)));
      pendingAssetMarks.current.set(itemId, mark);
    }
  }
  // inspectArchive may finish after the check: it applies the marks then.
  const pendingAssetMarks = useRef(new Map<string, (item: QueueItem) => QueueItem>());

  function patchAsset(itemId: string, key: string, change: Partial<AssetChoice>) {
    setItems((current) =>
      current.map((item) =>
        item.id === itemId && item.assets
          ? { ...item, assets: item.assets.map((a) => (a.key === key ? { ...a, ...change } : a)) }
          : item,
      ),
    );
  }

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
    // A duplicate found by a check still running must not be sent.
    await Promise.all(checks.current.values());
    // Let the checks' state reach the list before reading it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pending = itemsRef.current.filter((item) => item.state === 'ready');

    for (const item of pending) {
      patch(item.id, { state: 'uploading', progress: 0 });
      try {
        if (item.assets) {
          const chosen = item.assets.filter((asset) => asset.include);
          if (chosen.length === 0) throw new Error('Не отмечено ни одной модели из архива.');
          const created = await uploadArchiveAssets(
            item.file,
            chosen.map((asset) => ({ kind: asset.kind, name: asset.name.trim() || asset.key, entry: asset.key })),
            rigId === '' ? null : rigId,
            (fraction) => patch(item.id, { progress: fraction }),
          );
          patch(item.id, {
            state: 'done',
            progress: 1,
            entityIds: created.map((result, index) => ({
              kind: (chosen[index] as AssetChoice).kind,
              id: result.entityId,
              name: (chosen[index] as AssetChoice).name,
            })),
          });
          continue;
        }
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
          <code>.zip</code>, <code>.rar</code>, <code>.7z</code> — модель с текстурами или целый пак: из
          него можно выбрать несколько моделей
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
              <Fragment key={item.id}>
              <tr className={item.state === 'failed' ? 'row-failed' : undefined}>
                <td>
                  <div className="mono small">{item.file.name}</div>
                  <div className="muted small">
                    .{extensionOf(item.file.name)} · {(item.file.size / 1024 / 1024).toFixed(1)} МБ
                  </div>
                  {item.problem && <div className="error small">{item.problem}</div>}
                  {item.note && !item.problem && <div className="muted small">{item.note}</div>}
                  {item.checking && <div className="muted small">проверяю, нет ли такого файла…</div>}
                  {item.existing && (
                    <div className="warn small">
                      {'inList' in item.existing ? (
                        <>Тот же файл уже есть выше в списке: {item.existing.inList}</>
                      ) : (
                        <>
                          Этот файл уже загружен:{' '}
                          <button
                            type="button"
                            className="link"
                            onClick={() => navigate(`/${(item.existing as ExistingUpload).kind}/${(item.existing as ExistingUpload).id}`)}
                          >
                            {item.existing.name} →
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {item.entityIds && (
                    <div className="small">
                      {item.entityIds.map((created) => (
                        <button
                          key={created.id}
                          type="button"
                          className="link"
                          onClick={() => navigate(`/${created.kind}/${created.id}`)}
                        >
                          {created.name} →
                        </button>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  {!item.assets && (
                    <input
                      value={item.name}
                      onChange={(e) => patch(item.id, { name: e.target.value })}
                      disabled={item.state !== 'ready'}
                      aria-label={`Название для ${item.file.name}`}
                    />
                  )}
                </td>
                <td>
                  {!item.assets && (
                    <select
                      value={item.kind}
                      onChange={(e) => patch(item.id, { kind: e.target.value as EntityKind })}
                      disabled={item.state !== 'ready'}
                      aria-label={`Тип для ${item.file.name}`}
                    >
                      <option value="models">модель</option>
                      <option value="animations">анимация</option>
                    </select>
                  )}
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
                  {item.state === 'duplicate' && <span className="muted small">дубль — не загружаю</span>}
                </td>
              </tr>
              {item.assets && (
                <tr className="archive-assets-row">
                  <td colSpan={4}>
                    <ul className="archive-assets">
                      {item.assets.map((asset) => (
                        <li key={asset.key}>
                          <label className="choice">
                            <input
                              type="checkbox"
                              checked={asset.include}
                              disabled={item.state !== 'ready'}
                              onChange={(e) => patchAsset(item.id, asset.key, { include: e.target.checked })}
                            />
                          </label>
                          <input
                            value={asset.name}
                            disabled={item.state !== 'ready' || !asset.include}
                            onChange={(e) => patchAsset(item.id, asset.key, { name: e.target.value })}
                            aria-label={`Название для ${asset.key}`}
                          />
                          <select
                            value={asset.kind}
                            disabled={item.state !== 'ready' || !asset.include}
                            onChange={(e) => patchAsset(item.id, asset.key, { kind: e.target.value as EntityKind })}
                            aria-label={`Тип для ${asset.key}`}
                          >
                            <option value="models">модель</option>
                            <option value="animations">анимация</option>
                          </select>
                          <span className="muted small" title={asset.folder}>
                            {asset.formats} · {asset.folder || 'корень архива'}
                          </span>
                          {asset.existing && (
                            <button
                              type="button"
                              className="link warn small"
                              onClick={() => navigate(`/${asset.existing!.kind}/${asset.existing!.id}`)}
                            >
                              уже загружена: {asset.existing.name} →
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              )}
              </Fragment>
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
