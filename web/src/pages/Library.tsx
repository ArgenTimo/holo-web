import { useEffect, useMemo, useRef, useState } from 'react';
import { AutoThumbs } from '../components/AutoThumbs';
import { Link, useNavigate } from 'react-router-dom';

import {
  publishBlockers,
  type AnimationDoc,
  type ConversionJobDoc,
  type EntityKind,
  type ModelDoc,
  type RigDoc,
  type RuntimeFormat,
} from '@holo/shared';

import { ConfirmDialog } from '../components/ConfirmDialog';
import { Thumbnail } from '../components/Thumbnail';
import { deleteEntity, publish, regenerateOutputs, saveEntity, unpublish } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { OUTPUT_FORMATS } from '../lib/config';
import { useAnimations, useModels, useRigs } from '../lib/entities';
import { humanStatus } from '../lib/human-status';
import { useJobsByEntity } from '../lib/jobs';
import { usePersistedState } from '../lib/persisted-state';
import { useShortcuts } from '../lib/shortcuts';
import { useToast } from '../lib/toast';

type Entity = ModelDoc | AnimationDoc;
type Sort = 'recent' | 'name' | 'status';

const SORT_LABEL: Record<Sort, string> = {
  recent: 'избранное, затем новые',
  name: 'по названию',
  status: 'по статусу',
};

function isReady(kind: EntityKind, entity: Entity): boolean {
  return (
    publishBlockers({
      kind,
      files: entity.draftFiles,
      rigId: entity.rigId,
      fileBones: entity.metadata?.boneNames ?? null,
      validation: entity.validation,
      requiredFormats: OUTPUT_FORMATS as RuntimeFormat[],
      ...(kind === 'animations' ? { command: (entity as AnimationDoc).command } : {}),
      entityId: entity.id,
    }).length === 0
  );
}

function Card({
  kind,
  entity,
  rigs,
  job,
  selected,
  selecting,
  onToggle,
  onDelete,
  onFavorite,
  onPublishToggle,
  ready,
}: {
  kind: EntityKind;
  entity: Entity;
  rigs: RigDoc[];
  job: ConversionJobDoc | undefined;
  selected: boolean;
  selecting: boolean;
  onToggle(): void;
  /** Only for what can be deleted: never published (`deleteEntity`). */
  onDelete?(): void;
  onFavorite(): void;
  /** Publish when ready, unpublish when published; absent when neither applies. */
  onPublishToggle?(): void;
  ready: boolean;
}) {
  const status = humanStatus(kind, entity, job, OUTPUT_FORMATS as RuntimeFormat[]);
  const rig = rigs.find((r) => r.id === entity.rigId);

  // The last file uploaded for the record; a clip cut from a model has none
  // of its own, so the record's own date.
  const uploadedAt = entity.draftFiles.source?.uploadedAt ?? entity.createdAt;
  const uploaded = uploadedAt ? uploadedAt.toDate() : null;

  return (
    <div className={selected ? 'card-item selected' : 'card-item'}>
      {selecting && (
        <label className="card-select" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Выбрать ${entity.name}`} />
        </label>
      )}

      {!selecting && (
        <button
          type="button"
          className={entity.favorite ? 'card-favorite on' : 'card-favorite'}
          title={entity.favorite ? 'Убрать из избранного' : 'В избранное'}
          aria-label={entity.favorite ? `Убрать ${entity.name} из избранного` : `${entity.name} в избранное`}
          aria-pressed={entity.favorite === true}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onFavorite();
          }}
        >
          {entity.favorite ? '★' : '☆'}
        </button>
      )}

      {onDelete && !selecting && (
        <button
          type="button"
          className="card-delete"
          title="Удалить черновик"
          aria-label={`Удалить ${entity.name}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
        >
          ✕
        </button>
      )}

      <Link to={`/${kind}/${entity.id}`} className="card-link">
        {kind === 'models' && (
          <Thumbnail file={(entity as ModelDoc).draftFiles.thumbnail} alt={entity.name} />
        )}

        <div className="card-title">
          <strong>{entity.name}</strong>
          {entity.version > 0 && <span className="muted small">v{entity.version}</span>}
        </div>

        <div className="muted small">
          {rig ? rig.name : entity.rigId ?? 'риг не выбран'}
          {kind === 'animations' && (entity as AnimationDoc).command && (
            <>
              {' · '}
              <code>{(entity as AnimationDoc).command}</code>
            </>
          )}
        </div>

        {uploaded && (
          <div className="muted small card-date" title={uploaded.toLocaleString('ru-RU')}>
            загружено {formatUploaded(uploaded)}
          </div>
        )}

        {/* T6: one line, in words — the badges said the same thing in four
            pieces and none of them said what to do. */}
        <div className={`card-status card-status-${status.tone}`}>
          {status.tone === 'wait' && <span className="spinner" aria-hidden />} {status.title}
        </div>
      </Link>

      {onPublishToggle && !selecting && (
        <button
          type="button"
          className={entity.status === 'published' ? 'card-api on' : 'card-api'}
          title={
            entity.status === 'published'
              ? 'Опубликовано: доступно по API. Нажмите, чтобы снять с публикации.'
              : 'Готово: опубликовать, чтобы стало доступно по API.'
          }
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onPublishToggle();
          }}
        >
          {entity.status === 'published' ? '● в API' : ready ? 'опубликовать' : ''}
        </button>
      )}
    </div>
  );
}

/** 06 §6.1 — two tabs, a grid with thumbnails, filters by rig and status. */
export function Library() {
  const navigate = useNavigate();
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = usePersistedState<EntityKind>('library.tab', 'models');
  const [rigFilter, setRigFilter] = usePersistedState('library.rig', '');
  const [statusFilter, setStatusFilter] = usePersistedState('library.status', '');
  // v2: the default became «избранное, затем по дате загрузки» (the owner,
  // 2026-10-02); a sort picked before that is not carried over.
  const [sort, setSort] = usePersistedState<Sort>('library.sort.v2', 'recent');
  const [search, setSearch] = useState('');
  const [onlyFavorites, setOnlyFavorites] = usePersistedState('library.favorites', false);
  const [onlyPublished, setOnlyPublished] = usePersistedState('library.published', false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<'publish' | 'regenerate' | null>(null);
  const [busy, setBusy] = useState(false);

  // Deleted cards vanish at once and are deleted for real only after the
  // undo window: «Отменить» just keeps them. Leaving the page does them now.
  const UNDO_MS = 6000;
  const pending = useRef(new Map<string, { run(): void; timer: ReturnType<typeof setTimeout> }>());
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  function toggleFavorite(kind: EntityKind, entity: Entity) {
    void saveEntity({ kind, entityId: entity.id, favorite: !entity.favorite }).catch((caught) =>
      toast.error(describeCallableError(caught)),
    );
  }

  /** Publish or unpublish from the card, with the opposite as «Отменить». */
  function togglePublished(kind: EntityKind, entity: Entity) {
    const published = entity.status === 'published';
    const forward = published ? unpublish : publish;
    const back = published ? publish : unpublish;
    void forward({ kind, entityId: entity.id })
      .then(() =>
        toast.show(
          published ? `«${entity.name}» снята с публикации — в API её больше нет.` : `«${entity.name}» опубликована — доступна по API.`,
          'success',
          {
            durationMs: UNDO_MS,
            action: {
              label: 'Отменить',
              run: () =>
                void back({ kind, entityId: entity.id }).catch((caught) => toast.error(describeCallableError(caught))),
            },
          },
        ),
      )
      .catch((caught) => toast.error(describeCallableError(caught)));
  }

  function deleteLater(kind: EntityKind, entity: Entity) {
    setHidden((current) => new Set(current).add(entity.id));
    const run = () => {
      pending.current.delete(entity.id);
      void deleteEntity({ kind, entityId: entity.id })
        .then((result) => {
          const extra = result.data.linkedAnimations ?? 0;
          if (extra > 0) toast.show(`Вместе с «${entity.name}» удалено её анимаций: ${extra}.`);
        })
        .catch((caught) => {
          setHidden((current) => {
            const next = new Set(current);
            next.delete(entity.id);
            return next;
          });
          toast.error(`«${entity.name}» не удалена: ${describeCallableError(caught)}`);
        });
    };
    pending.current.set(entity.id, { run, timer: setTimeout(run, UNDO_MS) });
    toast.show(`«${entity.name}» удалена.`, 'info', {
      durationMs: UNDO_MS,
      action: {
        label: 'Отменить',
        run: () => {
          const entry = pending.current.get(entity.id);
          if (entry) clearTimeout(entry.timer);
          pending.current.delete(entity.id);
          setHidden((current) => {
            const next = new Set(current);
            next.delete(entity.id);
            return next;
          });
        },
      },
    });
  }

  useEffect(() => {
    const pendingNow = pending.current;
    const flush = () => {
      for (const entry of [...pendingNow.values()]) {
        clearTimeout(entry.timer);
        entry.run();
      }
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);
  const [selecting, setSelecting] = useState(false);

  const rigs = useRigs() ?? [];
  const models = useModels();
  const animations = useAnimations();
  const jobs = useJobsByEntity(true);

  const items: Entity[] | null = tab === 'models' ? models : animations;

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const list = (items ?? []).filter(
      (entity) =>
        (rigFilter === '' || entity.rigId === rigFilter) &&
        (statusFilter === '' || entity.status === statusFilter) &&
        (!onlyFavorites || entity.favorite === true) &&
        (!onlyPublished || entity.status === 'published') &&
        (needle === '' || entity.name.toLowerCase().includes(needle)),
    );

    const order = { draft: 0, published: 1, unpublished: 2 };
    return [...list].sort((a, b) => {
      // Favourites first, whatever the order below.
      const pinned = Number(b.favorite === true) - Number(a.favorite === true);
      if (pinned !== 0) return pinned;
      if (sort === 'name') return a.name.localeCompare(b.name, 'ru');
      const byStatus = sort === 'status' ? order[a.status] - order[b.status] : 0;
      // Newest upload first — the date the card shows.
      return byStatus || uploadedMillis(b) - uploadedMillis(a);
    });
  }, [items, rigFilter, statusFilter, search, sort, onlyFavorites, onlyPublished]);

  const filtersActive =
    rigFilter !== '' || statusFilter !== '' || search !== '' || onlyFavorites || onlyPublished;
  const selectedEntities = filtered.filter((entity) => selected.has(entity.id));
  const publishable = selectedEntities.filter((entity) => isReady(tab, entity));

  useShortcuts(
    useMemo(
      () => [
        { key: '/', description: 'поиск', run: () => searchRef.current?.focus() },
        { key: 'u', description: 'загрузить файлы', run: () => navigate('/upload') },
        { key: 'm', description: 'вкладка «Модели»', run: () => setTab('models') },
        { key: 'a', description: 'вкладка «Анимации»', run: () => setTab('animations') },
        { key: 'Escape', description: 'снять выделение', run: () => setSelected(new Set()) },
      ],
      [navigate, setTab],
    ),
  );

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function runBulk() {
    setBusy(true);
    let done = 0;
    let failed = 0;

    for (const entity of selectedEntities) {
      try {
        if (bulk === 'publish') {
          if (!isReady(tab, entity)) continue;
          await publish({ kind: tab, entityId: entity.id });
        } else {
          await regenerateOutputs({ kind: tab, entityId: entity.id });
        }
        done += 1;
      } catch {
        failed += 1;
      }
    }

    setBusy(false);
    setBulk(null);
    setSelected(new Set());

    if (failed === 0) toast.success(bulk === 'publish' ? `Опубликовано: ${done}.` : `Поставлено в очередь: ${done}.`);
    else toast.error(`Готово: ${done}, не удалось: ${failed}.`);
  }

  return (
    <main className="page">
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'models'}
          className={tab === 'models' ? 'tab active' : 'tab'}
          onClick={() => {
            setTab('models');
            setSelected(new Set());
          }}
        >
          Модели{models ? ` ${models.length}` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'animations'}
          className={tab === 'animations' ? 'tab active' : 'tab'}
          onClick={() => {
            setTab('animations');
            setSelected(new Set());
          }}
        >
          Анимации{animations ? ` ${animations.length}` : ''}
        </button>
      </div>

      <div className="row wrap toolbar">
        <input
          ref={searchRef}
          type="search"
          className="search"
          placeholder="Поиск по названию  /"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Поиск по названию"
        />

        <button
          type="button"
          className={onlyFavorites ? 'pill filter on' : 'pill filter'}
          aria-pressed={onlyFavorites}
          onClick={() => setOnlyFavorites(!onlyFavorites)}
        >
          ★ Избранное
        </button>
        <button
          type="button"
          className={onlyPublished ? 'pill filter on' : 'pill filter'}
          aria-pressed={onlyPublished}
          onClick={() => setOnlyPublished(!onlyPublished)}
          title="Только то, что доступно по API"
        >
          ● В API
        </button>

        {tab === 'models' && <AutoThumbs models={models} />}

        <details className="header-menu">
          <summary>Фильтры и выбор нескольких ▾</summary>
          <div className="header-menu-body">
            <select value={rigFilter} onChange={(e) => setRigFilter(e.target.value)} aria-label="Риг">
              <option value="">все риги</option>
              {rigs.map((rig) => (
                <option key={rig.id} value={rig.id}>
                  {rig.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Статус"
            >
              <option value="">любой статус</option>
              <option value="draft">черновик</option>
              <option value="published">опубликовано</option>
              <option value="unpublished">снято</option>
            </select>

            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Сортировка">
              {(Object.keys(SORT_LABEL) as Sort[]).map((value) => (
                <option key={value} value={value}>
                  {SORT_LABEL[value]}
                </option>
              ))}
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
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSelecting(!selecting);
                setSelected(new Set());
              }}
            >
              {selecting ? 'Готово' : 'Выбрать несколько'}
            </button>
          </div>
        </details>
      </div>

      {selected.size > 0 && (
        <div className="bulk-bar">
          <strong>Выбрано: {selected.size}</strong>
          <span className="spacer" />
          <button
            type="button"
            className="secondary"
            onClick={() => setBulk('publish')}
            disabled={publishable.length === 0}
            title={
              publishable.length === 0
                ? 'Ни одна из выбранных записей не готова к публикации'
                : undefined
            }
          >
            Опубликовать {publishable.length > 0 ? publishable.length : ''}
          </button>
          <button type="button" className="secondary" onClick={() => setBulk('regenerate')}>
            Пересобрать форматы
          </button>
          <button type="button" className="link" onClick={() => setSelected(new Set())}>
            снять выделение
          </button>
        </div>
      )}

      {items === null && (
        <div className="grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card-item skeleton" aria-hidden />
          ))}
        </div>
      )}

      {items !== null && items.length === 0 && (
        <div className="empty">
          <p>{tab === 'models' ? 'Моделей пока нет.' : 'Анимаций пока нет.'}</p>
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
        {filtered.filter((entity) => !hidden.has(entity.id)).map((entity) => (
          <Card
            key={entity.id}
            kind={tab}
            entity={entity}
            rigs={rigs}
            job={jobs.get(entity.id)}
            selected={selected.has(entity.id)}
            selecting={selecting}
            onToggle={() => toggle(entity.id)}
            {...(entity.status === 'draft' && entity.version === 0
              ? { onDelete: () => deleteLater(tab, entity) }
              : {})}
            onFavorite={() => toggleFavorite(tab, entity)}
            ready={isReady(tab, entity)}
            {...(entity.status === 'published' || isReady(tab, entity)
              ? { onPublishToggle: () => togglePublished(tab, entity) }
              : {})}
          />
        ))}
      </div>

      <ConfirmDialog
        open={bulk !== null}
        title={bulk === 'publish' ? `Опубликовать ${publishable.length}` : `Пересобрать ${selected.size}`}
        confirmLabel={bulk === 'publish' ? 'Опубликовать' : 'Пересобрать'}
        busy={busy}
        onConfirm={() => void runBulk()}
        onCancel={() => setBulk(null)}
      >
        {bulk === 'publish' ? (
          <>
            <p>Каждая запись публикуется отдельно, версия растёт только там, где изменилось содержимое.</p>
            {publishable.length < selectedEntities.length && (
              <p className="muted small">
                {selectedEntities.length - publishable.length} из выбранных не готовы и будут
                пропущены.
              </p>
            )}
          </>
        ) : (
          <p>
            Выходные форматы будут пересобраны из канонического GLB. Файлы не перезаливаются.
          </p>
        )}
      </ConfirmDialog>
    </main>
  );
}

/** When the record's file was last uploaded; a clip cut from a model, when it was made. */
function uploadedMillis(entity: { draftFiles: { source?: { uploadedAt: { toMillis(): number } } }; createdAt: { toMillis(): number } }): number {
  return (entity.draftFiles.source?.uploadedAt ?? entity.createdAt).toMillis();
}

/** «30 сент., 14:05» this year, «30 сент. 2025 г.» before. */
function formatUploaded(date: Date): string {
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return sameYear
    ? date.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}
