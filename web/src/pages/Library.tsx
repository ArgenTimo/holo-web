import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { AnimationDoc, EntityKind, ModelDoc, RigDoc } from '@holo/shared';

import { ConversionBadge, StatusBadge, ValidationBadge } from '../components/Badges';
import { useAnimations, useModels, useRigs } from '../lib/entities';

type Entity = ModelDoc | AnimationDoc;

function rigLabel(rigs: RigDoc[], rigId: string | null): string {
  if (!rigId) return 'риг не выбран';
  return rigs.find((r) => r.id === rigId)?.name ?? rigId;
}

function Card({ kind, entity, rigs }: { kind: EntityKind; entity: Entity; rigs: RigDoc[] }) {
  return (
    <Link className="card-item" to={`/${kind}/${entity.id}`}>
      <div className="card-title">
        <strong>{entity.name}</strong>
        <span className="muted small">v{entity.version}</span>
      </div>
      <div className="muted small">{rigLabel(rigs, entity.rigId)}</div>
      <div className="row wrap">
        <StatusBadge status={entity.status} />
        <ValidationBadge validation={entity.validation} />
        <ConversionBadge job={undefined} />
      </div>
    </Link>
  );
}

/** 06 §6.1 — two tabs, filters by rig and status. */
export function Library() {
  const [tab, setTab] = useState<EntityKind>('models');
  const [rigFilter, setRigFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const rigs = useRigs() ?? [];
  const models = useModels();
  const animations = useAnimations();

  const items: Entity[] | null = tab === 'models' ? models : animations;

  const filtered = (items ?? []).filter(
    (entity) =>
      (rigFilter === '' || entity.rigId === rigFilter) &&
      (statusFilter === '' || entity.status === statusFilter),
  );

  return (
    <main className="page">
      <div className="row wrap toolbar">
        <div className="tabs">
          <button
            type="button"
            className={tab === 'models' ? 'tab active' : 'tab'}
            onClick={() => setTab('models')}
          >
            Модели {models ? `(${models.length})` : ''}
          </button>
          <button
            type="button"
            className={tab === 'animations' ? 'tab active' : 'tab'}
            onClick={() => setTab('animations')}
          >
            Анимации {animations ? `(${animations.length})` : ''}
          </button>
        </div>

        <span className="spacer" />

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

        <Link className="button-link" to="/upload">
          Загрузить
        </Link>
      </div>

      {items === null && <p className="muted">Загрузка…</p>}

      {items !== null && filtered.length === 0 && (
        <p className="muted">
          {items.length === 0
            ? 'Пока ничего не загружено.'
            : 'Под фильтры ничего не подходит.'}
        </p>
      )}

      <div className="grid">
        {filtered.map((entity) => (
          <Card key={entity.id} kind={tab} entity={entity} rigs={rigs} />
        ))}
      </div>
    </main>
  );
}
