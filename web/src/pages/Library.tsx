import { useState } from 'react';
import { Link } from 'react-router-dom';

import {
  publishBlockers,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type ModelDoc,
  type RigDoc,
  type RuntimeFormat,
} from '@holo/shared';

import { ConversionBadge, StatusBadge, ValidationBadge } from '../components/Badges';
import { Thumbnail } from '../components/Thumbnail';
import { OUTPUT_FORMATS } from '../lib/config';
import { useAnimations, useModels, useRigs } from '../lib/entities';
import { useJobsByEntity } from '../lib/jobs';

type Entity = ModelDoc | AnimationDoc;

function rigLabel(rigs: RigDoc[], rigId: string | null): string {
  if (!rigId) return 'риг не выбран';
  return rigs.find((r) => r.id === rigId)?.name ?? rigId;
}

function Card({
  kind,
  entity,
  rigs,
  job,
}: {
  kind: EntityKind;
  entity: Entity;
  rigs: RigDoc[];
  job: ConversionJobDoc | undefined;
}) {
  const blockers = publishBlockers({
    kind,
    files: entity.draftFiles,
    rigId: entity.rigId,
    validation: entity.validation,
    requiredFormats: OUTPUT_FORMATS as RuntimeFormat[],
    ...(kind === 'animations' ? { command: (entity as AnimationDoc).command } : {}),
    entityId: entity.id,
  });

  const ready = blockers.length === 0 && entity.status !== 'published';

  return (
    <Link className="card-item" to={`/${kind}/${entity.id}`}>
      {kind === 'models' && (
        <Thumbnail file={(entity as ModelDoc).draftFiles.thumbnail} alt={entity.name} />
      )}

      <div className="card-title">
        <strong>{entity.name}</strong>
        {entity.version > 0 && <span className="muted small">v{entity.version}</span>}
      </div>

      <div className="muted small">
        {rigLabel(rigs, entity.rigId)}
        {kind === 'animations' && (entity as AnimationDoc).command && (
          <>
            {' · '}
            <code>{(entity as AnimationDoc).command}</code>
          </>
        )}
      </div>

      <div className="row wrap badges">
        <StatusBadge status={entity.status} />
        <ConversionBadge job={job} />
        <ValidationBadge validation={entity.validation} />
        {ready && <span className="badge badge-ok">готово к публикации</span>}
      </div>
    </Link>
  );
}

/** 06 §6.1 — two tabs, a grid with thumbnails, filters by rig and status. */
export function Library() {
  const [tab, setTab] = useState<EntityKind>('models');
  const [rigFilter, setRigFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');

  const rigs = useRigs() ?? [];
  const models = useModels();
  const animations = useAnimations();
  const jobs = useJobsByEntity(true);

  const items: Entity[] | null = tab === 'models' ? models : animations;

  const needle = search.trim().toLowerCase();
  const filtered = (items ?? []).filter(
    (entity) =>
      (rigFilter === '' || entity.rigId === rigFilter) &&
      (statusFilter === '' || entity.status === statusFilter) &&
      (needle === '' || entity.name.toLowerCase().includes(needle)),
  );

  const filtersActive = rigFilter !== '' || statusFilter !== '' || needle !== '';

  return (
    <main className="page">
      <div className="tabs">
        <button
          type="button"
          className={tab === 'models' ? 'tab active' : 'tab'}
          onClick={() => setTab('models')}
        >
          Модели{models ? ` ${models.length}` : ''}
        </button>
        <button
          type="button"
          className={tab === 'animations' ? 'tab active' : 'tab'}
          onClick={() => setTab('animations')}
        >
          Анимации{animations ? ` ${animations.length}` : ''}
        </button>
      </div>

      <div className="row wrap toolbar">
        <input
          type="search"
          className="search"
          placeholder="Поиск по названию"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select value={rigFilter} onChange={(e) => setRigFilter(e.target.value)}>
          <option value="">все риги</option>
          {rigs.map((rig) => (
            <option key={rig.id} value={rig.id}>
              {rig.name}
            </option>
          ))}
        </select>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">любой статус</option>
          <option value="draft">черновик</option>
          <option value="published">опубликовано</option>
          <option value="unpublished">снято</option>
        </select>

        {filtersActive && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setRigFilter('');
              setStatusFilter('');
              setSearch('');
            }}
          >
            сбросить
          </button>
        )}
      </div>

      {items === null && <p className="muted">Загрузка…</p>}

      {items !== null && items.length === 0 && (
        <div className="empty">
          <p>
            {tab === 'models' ? 'Моделей пока нет.' : 'Анимаций пока нет.'}
          </p>
          <p className="muted small">
            {tab === 'models'
              ? 'Загрузите .blend, .fbx, .glb или .zip с моделью и её текстурами.'
              : 'Загрузите файл анимации или извлеките клипы из уже загруженной модели.'}
          </p>
          <Link className="button-link" to="/upload">
            Загрузить файл
          </Link>
        </div>
      )}

      {items !== null && items.length > 0 && filtered.length === 0 && (
        <p className="muted">Под фильтры ничего не подходит.</p>
      )}

      <div className="grid">
        {filtered.map((entity) => (
          <Card
            key={entity.id}
            kind={tab}
            entity={entity}
            rigs={rigs}
            job={jobs.get(entity.id)}
          />
        ))}
      </div>
    </main>
  );
}
