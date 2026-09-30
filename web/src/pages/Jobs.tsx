import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import type { ConversionJobDoc } from '@holo/shared';
import { jobFraction, jobStages } from '@holo/shared';

import { dismissJobs, useDismissedJobs } from '../lib/dismissed-jobs';
import { useAnimations, useModels } from '../lib/entities';
import { jobSeconds, typicalSeconds, useActiveJobs, useRecentDoneJobs } from '../lib/jobs';

/**
 * What the converter is doing: the job in hand with its progress, the queue,
 * what failed and why, what finished lately (06 §6.4).
 *
 * Blender reports nothing while it works, so a bar moves by stage — the
 * converter writes each stage it enters onto the job (`job-progress.ts`) —
 * and creeps inside one at the pace recent jobs of the same kind went.
 */
export function Jobs() {
  const jobs = useActiveJobs(true);
  const done = useRecentDoneJobs(true);
  const dismissed = useDismissedJobs();
  const models = useModels() ?? [];
  const animations = useAnimations() ?? [];
  const names = new Map([...models, ...animations].map((entity) => [entity.id, entity.name]));

  const running = jobs.filter((job) => job.status === 'running');
  // Oldest first: the order the worker takes them in.
  const queued = jobs.filter((job) => job.status === 'queued').reverse();
  const failed = jobs.filter((job) => job.status === 'failed' && !dismissed.has(job.id));
  const now = useNow(running.length > 0 ? 500 : 5000);

  return (
    <main className="page narrow jobs-page">
      <h2>Конвертация</h2>

      <section>
        <h3>
          Сейчас <span className="muted small">{running.length > 0 ? running.length : ''}</span>
        </h3>
        {running.length === 0 ? (
          <p className="muted">{queued.length > 0 ? 'Конвертер вот-вот возьмёт задачу.' : 'Конвертер свободен.'}</p>
        ) : (
          <ul className="job-list">
            {running.map((job) => (
              <RunningJob key={job.id} job={job} name={names.get(job.entityId)} done={done} now={now} />
            ))}
          </ul>
        )}
      </section>

      {queued.length > 0 && (
        <section>
          <h3>
            В очереди <span className="muted small">{queued.length}</span>
          </h3>
          <ol className="job-list queued">
            {queued.map((job, index) => {
              const typical = typicalSeconds(done, job.mode);
              return (
                <li key={job.id} className="job-row">
                  <span className="job-place">{index + 1}</span>
                  <JobTitle job={job} name={names.get(job.entityId)} />
                  <span className="muted small">
                    {job.attempt > 0 ? 'повтор · ' : ''}
                    {typical !== null ? `обычно ~${formatSeconds(typical)}` : ''}
                  </span>
                  <div className="job-bar waiting" aria-hidden="true" />
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {failed.length > 0 && (
        <section>
          <div className="row wrap title-row">
            <h3>
              Не получилось <span className="muted small">{failed.length}</span>
            </h3>
            <button type="button" className="secondary" onClick={() => dismissJobs(failed.map((job) => job.id))}>
              Понятно, скрыть все
            </button>
          </div>
          <ul className="failed-jobs">
            {failed.map((job) => {
              const when = job.finishedAt ?? job.queuedAt;
              return (
                <li key={job.id} className="panel">
                  <div className="row wrap">
                    <JobTitle job={job} name={names.get(job.entityId)} />
                    <span className="muted small">{when ? when.toDate().toLocaleString('ru-RU') : ''}</span>
                    <span className="spacer" />
                    <button type="button" className="link" onClick={() => dismissJobs([job.id])}>
                      понятно
                    </button>
                  </div>
                  <p className="error small">{job.error?.message ?? 'Причина не записана.'}</p>
                  {(job.log?.stderr || job.log?.stdout) && (
                    <details>
                      <summary className="small">Журнал конвертера</summary>
                      <pre className="log">{(job.log.stderr || job.log.stdout).slice(-6000)}</pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section>
          <h3>Готово недавно</h3>
          <ul className="job-list">
            {done.slice(0, 12).map((job) => {
              const seconds = jobSeconds(job);
              return (
                <li key={job.id} className="job-row">
                  <span className="job-place ok" aria-hidden="true">✓</span>
                  <JobTitle job={job} name={names.get(job.entityId)} />
                  <span className="muted small">
                    {seconds !== null ? formatSeconds(seconds) : ''}
                    {job.finishedAt ? ` · ${ago(now - job.finishedAt.toMillis())}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}

function RunningJob({
  job,
  name,
  done,
  now,
}: {
  job: ConversionJobDoc;
  name: string | undefined;
  done: ConversionJobDoc[];
  now: number;
}) {
  const stages = jobStages(job);
  const stage = job.progress?.stage ?? null;
  const index = stage === null ? -1 : stages.findIndex((s) => s.id === stage);
  const typical = typicalSeconds(done, job.mode);
  const totalWeight = stages.reduce((sum, s) => sum + s.weight, 0);
  const current = index >= 0 ? stages[index] : undefined;
  // How long this stage usually takes: its share of a typical job.
  const stageTypical = current && typical !== null ? (typical * current.weight) / totalWeight : 10;
  const inStage = job.progress ? (now - job.progress.stageStartedAt.toMillis()) / 1000 : 0;
  const fraction = jobFraction(stages, stage, inStage, stageTypical);
  const elapsed = job.startedAt ? (now - job.startedAt.toMillis()) / 1000 : 0;
  const left = typical !== null ? typical - elapsed : null;

  return (
    <li className="job-row running">
      <JobTitle job={job} name={name} />
      <span className="muted small">
        {formatSeconds(elapsed)}
        {left === null ? '' : left > 0 ? ` · осталось ~${formatSeconds(left)}` : ' · дольше обычного'}
        {job.attempt > 1 ? ` · попытка ${job.attempt}` : ''}
      </span>
      <div
        className="job-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fraction * 100)}
        aria-label={`Прогресс: ${name ?? job.entityId}`}
      >
        <div className="job-bar-fill" style={{ width: `${Math.max(2, fraction * 100)}%` }} />
      </div>
      <div className="job-stage small">
        <span>{current ? current.label : 'Начинаю…'}</span>
        <span className="muted">
          {index >= 0 ? `шаг ${index + 1} из ${stages.length} · ` : ''}
          {Math.round(fraction * 100)}%
        </span>
      </div>
    </li>
  );
}

function JobTitle({ job, name }: { job: ConversionJobDoc; name: string | undefined }) {
  return (
    <span className="job-title">
      {name ? (
        <Link to={`/${job.entityType}/${job.entityId}`}>
          <strong>{name}</strong>
        </Link>
      ) : (
        <span className="muted">запись удалена</span>
      )}{' '}
      <span className="muted small">
        {job.mode === 'normalize'
          ? job.entityType === 'models'
            ? 'модель'
            : 'анимация'
          : job.mode === 'extract_clip'
            ? `клип ${job.clipName ?? ''}`
            : 'пересборка форматов'}
      </span>
    </span>
  );
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} с`;
  return `${Math.floor(s / 60)} мин ${String(s % 60).padStart(2, '0')} с`;
}

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} ч назад` : `${Math.floor(hours / 24)} д назад`;
}
