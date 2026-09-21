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
import { useConversionJobs, useEntity, useRigs } from '../lib/entities';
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

        <div className="row">
          <button type="button" className="secondary" onClick={() => inputRef.current?.click()}>
            {replacing === null ? 'Заменить файл' : `Загрузка ${Math.round(replacing * 100)}%`}
          </button>
          <input
            ref={inputRef}
            type="file"
            hidden
            onChange={(e) => void onReplace(e.target.files?.[0] ?? null)}
          />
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
