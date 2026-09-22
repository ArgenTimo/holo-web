import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import type {
  AnimationDoc,
  ConversionJobDoc,
  EntityKind,
  FileRef,
  ModelDoc,
  RigDoc,
} from '@holo/shared';

import { ConversionBadge, StatusBadge, ValidationBadge } from '../components/Badges';
import { ExtractClips } from '../components/ExtractClips';
import { PublishPanel } from '../components/PublishPanel';
import { describeCallableError, regenerateOutputs } from '../lib/callables';
import { useStorageUrl } from '../lib/storage-urls';
import { uploadThumbnail } from '../lib/thumbnail';
import { Viewer } from '../viewer/Viewer';
import { useConversionJobs, useEntity, useModels, useRigs } from '../lib/entities';
import { OUTPUT_FORMATS } from '../lib/config';
import { replaceSource } from '../lib/upload';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

function FileRow({ label, file, note }: { label: string; file: FileRef | undefined; note?: string }) {
  if (!file) {
    return (
      <tr>
        <td>{label}</td>
        <td className="muted" colSpan={3}>
          — {note ?? ''}
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td>{label}</td>
      <td>{formatBytes(file.sizeBytes)}</td>
      <td>
        <code className="hash" title={file.contentHash}>
          {file.contentHash.replace('sha256:', '').slice(0, 12)}…
        </code>
      </td>
      <td className="muted small">{note ?? ''}</td>
    </tr>
  );
}

function ConversionPanel({ job }: { job: ConversionJobDoc | undefined }) {
  if (!job) return <p className="muted">Конвертация не запускалась.</p>;

  return (
    <div className={`panel panel-${job.status}`}>
      <div className="row wrap">
        <ConversionBadge job={job} />
        {job.status === 'done' && <span className="badge badge-ok">сконвертировано</span>}
        {job.blenderVersion && <span className="muted small">Blender {job.blenderVersion}</span>}
        <span className="muted small">попытка {job.attempt}</span>
      </div>

      {job.error && (
        <p className="error">
          <strong>{job.error.code}</strong> — {job.error.message}
        </p>
      )}

      {job.log?.stderr && (
        <details>
          <summary>Лог Blender</summary>
          <pre className="log">{job.log.stderr.slice(-4000)}</pre>
        </details>
      )}
    </div>
  );
}

/**
 * 06 §6.1 — source and output files, conversion status, metadata, validation.
 * The 3D viewer arrives in S4; it renders the canonical GLB (11 §11.8).
 */
export function EntityDetail({ kind }: { kind: EntityKind }) {
  const { id } = useParams<{ id: string }>();
  const entity = useEntity<ModelDoc | AnimationDoc>(kind, id);
  const jobs = useConversionJobs(id);
  const rigs: RigDoc[] = useRigs() ?? [];
  const inputRef = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  // 11 §11.8 — the viewer always renders the canonical GLB, never an output
  // and never the source.
  const canonicalUrl = useStorageUrl(entity?.draftFiles?.canonical?.path);

  // 06 §6.2 — an animation is played on a model with the SAME rig. Anything
  // else is not a preview, it is a guess: tracks bind by node name (04 §4.6).
  const allModels = useModels() ?? [];
  const compatibleModels =
    kind === 'animations' && entity?.rigId
      ? allModels.filter((model) => model.rigId === entity.rigId && model.draftFiles.canonical)
      : [];
  const [hostModelId, setHostModelId] = useState<string>('');
  const hostModel = compatibleModels.find((model) => model.id === hostModelId);
  const hostUrl = useStorageUrl(hostModel?.draftFiles.canonical?.path);

  if (entity === undefined) return <main className="page muted">Загрузка…</main>;
  if (entity === null) {
    return (
      <main className="page">
        <p className="muted">Запись не найдена.</p>
        <Link to="/">← В библиотеку</Link>
      </main>
    );
  }

  const rig = rigs.find((r) => r.id === entity.rigId) ?? null;
  const latestJob = jobs[0];
  const isModel = kind === 'models';

  async function onReplace(file: File | null) {
    if (!file || !id) return;
    setError(null);
    setReplacing(0);
    try {
      await replaceSource(kind, id, file, setReplacing);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setReplacing(null);
    }
  }

  return (
    <main className="page">
      <div className="row wrap">
        <Link to="/">← В библиотеку</Link>
        <span className="spacer" />
      </div>

      <div className="row wrap">
        <h2>{entity.name}</h2>
        <StatusBadge status={entity.status} />
        <ValidationBadge validation={entity.validation} />
        <span className="muted small">версия {entity.version}</span>
      </div>

      <p className="muted small">
        <code>{entity.id}</code> · риг: {rig ? rig.name : <em>не выбран</em>}
      </p>

      <section>
        <h3>Просмотр</h3>

        {kind === 'animations' && (
          <div className="row wrap" style={{ marginBottom: 10 }}>
            <label className="label" htmlFor="host" style={{ margin: 0 }}>
              Проиграть на модели
            </label>
            <select id="host" value={hostModelId} onChange={(e) => setHostModelId(e.target.value)}>
              <option value="">только скелет</option>
              {compatibleModels.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </select>
            {entity.rigId && compatibleModels.length === 0 && (
              <span className="muted small">
                Совместимых моделей нет — показываем сам файл анимации.
              </span>
            )}
            {!entity.rigId && (
              <span className="muted small">Риг не выбран — совместимость неизвестна.</span>
            )}
          </div>
        )}

        <Viewer
          modelUrl={kind === 'animations' && hostUrl ? hostUrl : canonicalUrl}
          {...(kind === 'animations' && hostUrl ? { animationUrl: canonicalUrl } : {})}
          placeholder={
            entity.draftFiles.source
              ? 'Ждём конвертацию — превью строится по каноническому GLB'
              : 'Файл не загружен'
          }
          {...(isModel && entity.currentUploadId
            ? {
                onThumbnail: async (blob: Blob) => {
                  await uploadThumbnail(kind, entity.id, entity.currentUploadId as string, blob);
                },
              }
            : {})}
        />
      </section>

      <section>
        <h3>Конвертация</h3>
        <ConversionPanel job={latestJob} />
      </section>

      <section>
        <h3>Файлы</h3>
        <table className="files">
          <thead>
            <tr>
              <th>Файл</th>
              <th>Размер</th>
              <th>Хеш</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <FileRow
              label="исходник"
              file={entity.draftFiles.source}
              note="хранится, в API не отдаётся"
            />
            <FileRow
              label="канонический GLB"
              file={entity.draftFiles.canonical}
              note="из него строятся превью, метаданные и все форматы"
            />
            {OUTPUT_FORMATS.map((format) => (
              <FileRow
                key={format}
                label={`выход · ${format}`}
                file={entity.draftFiles.outputs[format]}
                note={
                  entity.draftFiles.outputs[format]
                    ? format === 'usdz'
                      ? 'не проверено на устройстве'
                      : ''
                    : 'не хватает для публикации'
                }
              />
            ))}
            {isModel && <FileRow label="превью" file={entity.draftFiles.thumbnail} />}
          </tbody>
        </table>

        <div className="row wrap">
          <button type="button" className="secondary" onClick={() => inputRef.current?.click()}>
            {replacing === null ? 'Заменить файл' : `Загрузка ${Math.round(replacing * 100)}%`}
          </button>
          <input
            ref={inputRef}
            type="file"
            hidden
            onChange={(e) => void onReplace(e.target.files?.[0] ?? null)}
          />
          {/* 11 §11.4 — widening OUTPUT_FORMATS needs no re-upload. */}
          <button
            type="button"
            className="secondary"
            disabled={regenerating || !entity.draftFiles.canonical}
            title={
              entity.draftFiles.canonical
                ? 'Пересобрать выходные форматы из канонического GLB'
                : 'Нужен канонический GLB'
            }
            onClick={() => {
              setRegenerating(true);
              setError(null);
              regenerateOutputs({ kind, entityId: entity.id })
                .catch((caught) => setError(describeCallableError(caught)))
                .finally(() => setRegenerating(false));
            }}
          >
            {regenerating ? 'Постановка в очередь…' : 'Перегенерировать выходные форматы'}
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      <section>
        <h3>Проверка</h3>
        {entity.validation.issues.length === 0 ? (
          <p className="muted">
            {entity.validation.status === 'pending'
              ? 'Ещё не проверялось — ждём конвертации.'
              : 'Замечаний нет.'}
          </p>
        ) : (
          <ul className="issues">
            {entity.validation.issues.map((issue, index) => (
              <li key={`${issue.code}-${index}`} className={`issue issue-${issue.severity}`}>
                <code>{issue.code}</code> {issue.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Only a model's canonical GLB carries a clip library; an animation's
          holds the one clip it is (11 §11.7, §11.8). */}
      {isModel && (
        <ExtractClips
          modelId={entity.id}
          clipNames={(entity as ModelDoc).metadata?.clipNames ?? []}
        />
      )}

      <PublishPanel kind={kind} entity={entity} />

      <section>
        <h3>Метаданные</h3>
        {entity.metadata === null ? (
          <p className="muted">Появятся после конвертации.</p>
        ) : (
          <pre className="log">{JSON.stringify(entity.metadata, null, 2)}</pre>
        )}
      </section>
    </main>
  );
}
