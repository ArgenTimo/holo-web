import { Link } from 'react-router-dom';

import { dismissJobs, useDismissedJobs } from '../lib/dismissed-jobs';
import { useAnimations, useModels } from '../lib/entities';
import { useActiveJobs } from '../lib/jobs';

/**
 * What failed, and why — behind the header's «не получилось» (06 §6.4).
 *
 * The count used to be a link to the library, where the failure was one card
 * among forty. Each failure is here with its record, its reason and the
 * converter's log; «Понятно» takes it out of the count.
 */
export function Jobs() {
  const jobs = useActiveJobs(true);
  const dismissed = useDismissedJobs();
  const models = useModels() ?? [];
  const animations = useAnimations() ?? [];
  const names = new Map([...models, ...animations].map((entity) => [entity.id, entity.name]));

  const failed = jobs.filter((job) => job.status === 'failed' && !dismissed.has(job.id));

  return (
    <main className="page narrow">
      <div className="row wrap title-row">
        <h2>Не получилось</h2>
        {failed.length > 0 && (
          <button type="button" className="secondary" onClick={() => dismissJobs(failed.map((job) => job.id))}>
            Понятно, скрыть все ({failed.length})
          </button>
        )}
      </div>

      {failed.length === 0 && <p className="muted">Ошибок, которые вы ещё не смотрели, нет.</p>}

      <ul className="failed-jobs">
        {failed.map((job) => {
          const name = names.get(job.entityId);
          const when = job.finishedAt ?? job.queuedAt;
          return (
            <li key={job.id} className="panel">
              <div className="row wrap">
                {name ? (
                  <Link to={`/${job.entityType}/${job.entityId}`}>
                    <strong>{name}</strong>
                  </Link>
                ) : (
                  <span className="muted">запись удалена</span>
                )}
                <span className="muted small">
                  {job.mode === 'normalize' ? 'конвертация' : job.mode === 'extract_clip' ? `клип ${job.clipName}` : 'пересборка форматов'}
                  {' · '}
                  {when ? when.toDate().toLocaleString('ru-RU') : ''}
                </span>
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
    </main>
  );
}
