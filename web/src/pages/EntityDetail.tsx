import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import type {
  AnimationDoc,
  ConversionJobDoc,
  EntityKind,
  FileRef,
  ModelDoc,
  ModelMetadata,
  RigDoc,
} from '@holo/shared';
import {
  clipModels,
  formatsForKind,
  glitchSettings,
  rainSettings,
  shimmerSettings,
  styleSettings,
  wireframeSettings,
  type GlitchSettings,
  type RainSettings,
  type ShimmerSettings,
  type StyleSettings,
  type WireframeSettings,
} from '@holo/shared';

import { ConversionBadge, StatusBadge, ValidationBadge } from '../components/Badges';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { EntityProperties } from '../components/EntityProperties';
import { EmbeddedAnimations } from '../components/EmbeddedAnimations';
import { ModelScale } from '../components/ModelScale';
import { AnimationReviewList } from '../components/AnimationReviewList';
import { EffectPanel } from '../components/EffectPanel';
import { RainPanel } from '../components/RainPanel';
import { ShimmerPanel } from '../components/ShimmerPanel';
import { StylePanel } from '../components/StylePanel';
import { WireframePanel } from '../components/WireframePanel';
import type { EffectState } from '../components/EffectReport';
import type { ProbeOptions } from '../viewer/probe';
import { ExtractClips } from '../components/ExtractClips';
import { FxStudioLink } from '../components/FxStudioLink';
import { StatusCard } from '../components/NextStep';
import { PublishPanel } from '../components/PublishPanel';
import { OUTPUT_FORMATS } from '../lib/config';
import { QUALITY_TIERS, TIER_LABEL } from '@holo/shared';
import { adoptRig, deleteEntity, regenerateOutputs, saveEntity } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useAnimations, useConversionJobs, useEntity, useModels, useRigs } from '../lib/entities';
import { humanStatus, type FixTarget } from '../lib/human-status';
import { useModelReviews } from '../lib/reviews';
import { useStorageUrl } from '../lib/storage-urls';
import { uploadThumbnail } from '../lib/thumbnail';
import { useToast } from '../lib/toast';
import { replaceSource } from '../lib/upload';
import { Viewer } from '../viewer/Viewer';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

function FileRow({
  label,
  file,
  note,
  muted,
}: {
  label: string;
  file: FileRef | undefined;
  note?: string;
  muted?: boolean;
}) {
  return (
    <tr className={muted ? 'row-muted' : undefined}>
      <td>{label}</td>
      {file ? (
        <>
          <td>{formatBytes(file.sizeBytes)}</td>
          <td>
            <code className="hash" title={file.contentHash}>
              {file.contentHash.replace('sha256:', '').slice(0, 10)}…
            </code>
          </td>
        </>
      ) : (
        <td className="muted" colSpan={2}>
          —
        </td>
      )}
      <td className="muted small">{note ?? ''}</td>
    </tr>
  );
}

function ConversionSection({ job }: { job: ConversionJobDoc | undefined }) {
  if (!job) {
    return (
      <section id="conversion">
        <h3>Конвертация</h3>
        <p className="muted">Ещё не запускалась.</p>
      </section>
    );
  }

  const dropped = job.droppedObjects ?? [];

  return (
    <section id="conversion">
      <h3>Конвертация</h3>

      <div className={job.status === 'failed' ? 'panel panel-failed' : 'panel'}>
        <div className="row wrap">
          <ConversionBadge job={job} />
          {job.status === 'done' && <span className="badge badge-ok">готово</span>}
          {job.blenderVersion && <span className="muted small">Blender {job.blenderVersion}</span>}
          {job.attempt > 1 && <span className="muted small">попытка {job.attempt}</span>}
        </div>

        {job.error && (
          <p className="error">
            <strong>{job.error.code}</strong> — {job.error.message}
          </p>
        )}

        {dropped.length > 0 && (
          <div className="note">
            <strong>Из сцены исключено объектов: {dropped.length}</strong>
            <div className="muted small">
              Скрытое в файле не попадает в рантайм — иначе хай-поли исходник и виджеты рига
              приехали бы второй моделью внутри первой.
            </div>
            <ul className="dropped">
              {dropped.slice(0, 12).map((object) => (
                <li key={object.name}>
                  <code>{object.name}</code>{' '}
                  <span className="muted small">
                    {object.type.toLowerCase()} · {object.reason}
                  </span>
                </li>
              ))}
              {dropped.length > 12 && (
                <li className="muted small">и ещё {dropped.length - 12}</li>
              )}
            </ul>
          </div>
        )}

        {job.log?.stderr && (
          <details>
            <summary>Лог Blender</summary>
            <pre className="log">{job.log.stderr.slice(-4000)}</pre>
          </details>
        )}
      </div>
    </section>
  );
}

function MetadataSection({
  metadata,
  kind,
}: {
  metadata: ModelDoc['metadata'] | AnimationDoc['metadata'];
  kind: EntityKind;
}) {
  if (metadata === null) {
    return (
      <section>
        <h3>Что в файле</h3>
        <p className="muted">Появится после конвертации.</p>
      </section>
    );
  }

  const model = metadata as ModelMetadata;
  const animation = metadata as AnimationDoc['metadata'];

  return (
    <section>
      <h3>Что в файле</h3>
      <dl className="facts">
        {kind === 'models' && (
          <>
            <dt>Треугольников</dt>
            <dd>{model.triangleCount.toLocaleString('ru-RU')}</dd>
            <dt>Высота</dt>
            <dd>{model.heightM.toFixed(2)} м</dd>
            <dt>Текстуры</dt>
            <dd>{model.textureMaxSize ? `до ${model.textureMaxSize}px` : 'нет'}</dd>
          </>
        )}
        <dt>Костей</dt>
        <dd title={(metadata as ModelMetadata).boneNames.join(', ')}>
          {(metadata as ModelMetadata).boneNames.length}
        </dd>
        <dt>Клипов</dt>
        <dd>
          {kind === 'models' ? (
            model.clipNames.length > 0 ? (
              <ul className="clip-list">
                {model.clipNames.map((name) => (
                  <li key={name}>
                    <code>{name}</code>
                  </li>
                ))}
              </ul>
            ) : (
              'нет'
            )
          ) : (animation?.clips ?? []).length > 0 ? (
            <ul className="clip-list">
              {(animation?.clips ?? []).map((clip) => (
                <li key={clip.name}>
                  <code>{clip.name}</code>{' '}
                  <span className="muted small mono">{clip.durationS.toFixed(2)} с</span>
                </li>
              ))}
            </ul>
          ) : (
            'нет'
          )}
        </dd>
      </dl>
    </section>
  );
}

/** 06 §6.1 — the model and animation detail screens. */
export function EntityDetail({ kind }: { kind: EntityKind }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const entity = useEntity<ModelDoc | AnimationDoc>(kind, id);
  const jobs = useConversionJobs(id);
  const rigs: RigDoc[] = useRigs() ?? [];
  const inputRef = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState<number | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const canonicalUrl = useStorageUrl(entity?.draftFiles?.canonical?.path);

  const allModels = useModels() ?? [];
  // Every converted model: the same rig plays the file as it is, another
  // skeleton gets it moved across (retarget.ts) — a preview only.
  const compatibleModels = kind === 'animations' ? allModels.filter((model) => model.draftFiles.canonical) : [];
  const sameRigModels = compatibleModels.filter((model) => entity?.rigId && model.rigId === entity.rigId);
  const otherModels = compatibleModels.filter((model) => !(entity?.rigId && model.rigId === entity.rigId));
  const [hostModelId, setHostModelId] = useState<string>('');
  // A model of the same rig, chosen for the operator: the animation is seen
  // on a body the moment the page opens (the owner, 2026-09-28).
  const [hostChosen, setHostChosen] = useState(false);
  useEffect(() => {
    if (hostChosen || kind !== 'animations' || !entity?.rigId) return;
    const first = allModels.find((model) => model.rigId === entity.rigId && model.draftFiles.canonical);
    if (first) {
      setHostModelId(first.id);
      setHostChosen(true);
    }
  }, [hostChosen, kind, entity?.rigId, allModels]);
  const hostModel = compatibleModels.find((model) => model.id === hostModelId);
  const hostUrl = useStorageUrl(hostModel?.draftFiles.canonical?.path);

  // The model screen's half of «проверить анимацию на модели»: any animation
  // on the same rig, played on this model (T6).
  const allAnimations = useAnimations() ?? [];
  const compatibleAnimations =
    kind === 'models' ? allAnimations.filter((animation) => animation.draftFiles.canonical) : [];
  // Approved first, rejected last, greyed (decision 0026).
  const verdicts = useModelReviews(kind === 'models' ? id : undefined);
  // Effects shown in the viewer (decision 0027); what the app gets is on the record.
  // On from the start: the operator sees what it covers on any model, any
  // animation, without looking for the switch (the owner, 2026-09-28).
  const [previewEffects, setPreviewEffects] = useState<string[]>(['holo_glitch']);
  // The glitch's settings as the panel shows them: the model's saved ones
  // until a knob moves (decision 0027).
  const savedModel = kind === 'models' ? (entity as ModelDoc | null | undefined) : undefined;
  const savedGlitch = useMemo(
    () => glitchSettings(savedModel?.effectSettings?.['holo_glitch'] as Partial<GlitchSettings> | undefined, savedModel?.effectIntensity?.['holo_glitch']),
    [savedModel?.effectSettings, savedModel?.effectIntensity],
  );
  const [editedGlitch, setEditedGlitch] = useState<GlitchSettings | null>(null);
  const glitch = editedGlitch ?? savedGlitch;
  const [effectState, setEffectState] = useState<EffectState>({ status: 'off', progress: 0, track: null });
  const [showZones, setShowZones] = useState(false);
  const [panelTab, setPanelTab] = useState<'animations' | 'effects' | 'publish' | 'props'>('animations');
  // The object dragged through the model for the contact glitch (decision 0028).
  const [probe, setProbe] = useState<ProbeOptions | null>(null);
  // The rain (decision 0029): shown on demand; the signal stands in for the app's.
  const savedRain = useMemo(
    () => rainSettings(savedModel?.effectSettings?.['holo_rain'] as Partial<RainSettings> | undefined),
    [savedModel?.effectSettings],
  );
  const [editedRain, setEditedRain] = useState<RainSettings | null>(null);
  const rain = editedRain ?? savedRain;
  const [rainPreview, setRainPreview] = useState(false);
  const [rainSignal, setRainSignal] = useState(1);
  // The shimmer (decision 0030).
  const savedShimmer = useMemo(
    () => shimmerSettings(savedModel?.effectSettings?.['holo_shimmer'] as Partial<ShimmerSettings> | undefined),
    [savedModel?.effectSettings],
  );
  const [editedShimmer, setEditedShimmer] = useState<ShimmerSettings | null>(null);
  const shimmer = editedShimmer ?? savedShimmer;
  const [shimmerPreview, setShimmerPreview] = useState(false);
  // The style and the wireframe (decision 0033).
  const savedStyle = useMemo(
    () => styleSettings(savedModel?.effectSettings?.['holo_style'] as Partial<StyleSettings> | undefined),
    [savedModel?.effectSettings],
  );
  const [editedStyle, setEditedStyle] = useState<StyleSettings | null>(null);
  const style = editedStyle ?? savedStyle;
  const savedWire = useMemo(
    () => wireframeSettings(savedModel?.effectSettings?.['holo_wireframe'] as Partial<WireframeSettings> | undefined),
    [savedModel?.effectSettings],
  );
  const [editedWire, setEditedWire] = useState<WireframeSettings | null>(null);
  const wire = editedWire ?? savedWire;
  const [wirePreview, setWirePreview] = useState(false);
  const rainShown = useMemo(
    () => (rainPreview ? { ...rain, intensity: rain.intensity * rainSignal } : null),
    [rainPreview, rain, rainSignal],
  );
  const embeddedAnimations =
    // Its own clips, and the ones it carried that another model brought first (0032).
    kind === 'models' && id ? allAnimations.filter((animation) => clipModels(animation).includes(id)) : [];
  const nativeAnimationIds = useMemo(() => new Set(embeddedAnimations.map((animation) => animation.id)), [embeddedAnimations]);
  const [guestAnimationId, setGuestAnimationId] = useState<string>('');
  const guestAnimation = compatibleAnimations.find((animation) => animation.id === guestAnimationId);
  const guestUrl = useStorageUrl(guestAnimation?.draftFiles.canonical?.path);

  if (entity === undefined) return <main className="page muted">Загрузка…</main>;
  if (entity === null) {
    return (
      <main className="page">
        <p className="muted">Запись не найдена.</p>
        <Link to="/">← В библиотеку</Link>
      </main>
    );
  }

  const latestJob = jobs[0];
  const isModel = kind === 'models';
  const rig = rigs.find((candidate) => candidate.id === entity.rigId);
  // 04 §4.6: the file already names its bones. Offered when there is no rig,
  // or the one there does not fit — the case that used to end in a hand-typed
  // bone list or BONES_MISSING.
  const rigNeedsFixing =
    (entity.metadata?.boneNames.length ?? 0) > 0 &&
    (!entity.rigId || entity.validation.issues.some((issue) => issue.code === 'BONES_MISSING'));

  // A mesh without a skeleton: the basic rig (autorig.py), then a new
  // conversion from the stored source.
  const isStatic = isModel && entity.metadata !== null && (entity.metadata?.boneNames.length ?? 0) === 0;
  async function onAutoRig() {
    if (!id) return;
    await runAction(
      'autorig',
      async () => {
        // The rig chosen by hand, if any, is not this skeleton: the model is
        // put on "Mixamo" when the rig is built (adopt.ts).
        await saveEntity({ kind: 'models', entityId: id, autoRig: true, rigId: null });
        await regenerateOutputs({ kind: 'models', entityId: id, reconvert: true });
      },
      'Базовый риг добавляется — модель конвертируется заново, это займёт минуту.',
    );
  }

  async function onAdoptRig() {
    if (!id) return;
    await runAction('adopt', async () => {
      const result = await adoptRig({ kind, entityId: id });
      const r = result.data;
      toast.success(
        `${r.created ? 'Создан риг' : 'Назначен риг'} «${r.rigName}» — ${r.boneCount} костей` +
          (r.movedAnimations > 0 ? `; анимаций модели перенесено: ${r.movedAnimations}` : '') +
          '.',
      );
    });
  }
  const status = humanStatus(kind, entity, latestJob, OUTPUT_FORMATS);
  const canDelete = entity.status === 'draft' && entity.version === 0;

  async function onReplace(file: File | null) {
    if (!file || !id) return;
    setReplacing(0);
    try {
      await replaceSource(kind, id, file, setReplacing);
      toast.success('Файл заменён — конвертация запущена.');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setReplacing(null);
    }
  }

  /** The status card's fix: open what does it, and bring it into view. */
  function onFix(target: FixTarget) {
    if (target === 'upload') {
      inputRef.current?.click();
      return;
    }
    if (target === 'properties' || target === 'more') setMoreOpen(true);
    const id_ = target === 'more' ? 'more' : target;
    requestAnimationFrame(() =>
      document.getElementById(id_)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  async function runAction(label: string, action: () => Promise<unknown>, done?: string) {
    setWorking(label);
    try {
      await action();
      if (done) toast.success(done);
    } catch (caught) {
      toast.error(describeCallableError(caught));
    } finally {
      setWorking(null);
    }
  }

  // properties, checks, files, actions, delete — the «Свойства» tab of a model, a <details> of an animation
  const more = (
    <>

        <div className="row wrap badges">
          <StatusBadge status={entity.status} />
          <ValidationBadge validation={entity.validation} hasSource={Boolean(entity.draftFiles.source)} />
          <code className="muted small">{entity.id}</code>
        </div>

        <EntityProperties kind={kind} entity={entity} rigs={rigs} />

        <section id="validation">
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
                  <div className="issue-head">
                    <code>{issue.code}</code>
                    <span className={`badge badge-${issue.severity}`}>
                      {issue.severity === 'error' ? 'блокирует публикацию' : 'предупреждение'}
                    </span>
                  </div>
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
        </section>

        <ConversionSection job={latestJob} />

        <MetadataSection metadata={entity.metadata} kind={kind} />

        <section id="files">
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
                muted
              />
              <FileRow
                label="канонический GLB"
                file={entity.draftFiles.canonical}
                note="из него строятся превью, метаданные и все форматы"
              />
              {formatsForKind(isModel ? 'models' : 'animations', OUTPUT_FORMATS).map((format) => (
                <FileRow
                  key={format}
                  label={`выход · ${format === 'obj' ? 'obj (.zip)' : format}`}
                  file={entity.draftFiles.outputs[format]}
                  note={
                    entity.draftFiles.outputs[format]
                      ? format === 'usdz'
                        ? 'не проверено на устройстве'
                        : 'отдаётся по API'
                      : 'не хватает для публикации'
                  }
                />
              ))}
              {isModel && QUALITY_TIERS.filter((tier) => (entity as ModelDoc).draftFiles.tiers?.[tier]).reverse().map((tier) => (
                <FileRow
                  key={tier}
                  label={`качество · ${TIER_LABEL[tier]}`}
                  file={(entity as ModelDoc).draftFiles.tiers?.[tier]}
                  note="тот же GLB с лёгкими текстурами — телефон выбирает ?quality= (решение 0038)"
                />
              ))}
              {isModel && (
                <FileRow
                  label="превью"
                  file={entity.draftFiles.thumbnail}
                  note={entity.draftFiles.thumbnail ? '' : 'снимите во вьюере выше'}
                />
              )}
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

            <button
              type="button"
              className="secondary"
              disabled={working !== null || !entity.draftFiles.source}
              title="Прогнать исходник через Blender заново — например, после изменения конвертера"
              onClick={() =>
                void runAction(
                  'reconvert',
                  () => regenerateOutputs({ kind, entityId: entity.id, reconvert: true }),
                  'Переконвертация поставлена в очередь.',
                )
              }
            >
              {working === 'reconvert' ? 'Ставлю в очередь…' : 'Переконвертировать из исходника'}
            </button>

            <button
              type="button"
              className="secondary"
              disabled={working !== null || !entity.draftFiles.canonical}
              title="Пересобрать выходные форматы из канонического GLB"
              onClick={() =>
                void runAction(
                  'regen',
                  () => regenerateOutputs({ kind, entityId: entity.id }),
                  'Пересборка форматов поставлена в очередь.',
                )
              }
            >
              {working === 'regen' ? 'Ставлю в очередь…' : 'Пересобрать форматы'}
            </button>
          </div>
        </section>

        {isModel && (
          <ExtractClips
            modelId={entity.id}
            clipNames={(entity as ModelDoc).metadata?.clipNames ?? []}
          />
        )}

        {canDelete && (
          <section className="danger-zone">
            <h3>Удалить</h3>
            <p className="muted small">
              Удалять можно только то, что никогда не публиковалось. Опубликованные файлы не
              удаляются никогда — телефон, который их скачал, не должен сломаться.
            </p>
            <button
              type="button"
              className="secondary danger-button"
              disabled={working !== null}
              onClick={() => setConfirmingDelete(true)}
            >
              Удалить «{entity.name}»
            </button>

            <ConfirmDialog
              open={confirmingDelete}
              title={`Удалить «${entity.name}»`}
              confirmLabel="Удалить"
              tone="danger"
              busy={working === 'delete'}
              onConfirm={() =>
                void runAction('delete', async () => {
                  await deleteEntity({ kind, entityId: entity.id });
                  setConfirmingDelete(false);
                  navigate('/');
                }, 'Запись удалена.')
              }
              onCancel={() => setConfirmingDelete(false)}
            >
              <p>Запись будет удалена без возможности вернуть.</p>
              <p className="muted small">
                Загруженный файл останется в хранилище эмулятора — удаление записи по ошибке не
                должно стоить исходника.
              </p>
            </ConfirmDialog>
          </section>
        )}
    </>
  );

  return (
    <main className="page">
      <nav className="crumbs">
        <Link to="/">Библиотека</Link>
        <span>/</span>
        <span>{isModel ? 'Модели' : 'Анимации'}</span>
      </nav>

      <div className="row wrap title-row">
        <button
          type="button"
          className={entity.favorite ? 'card-favorite on inline' : 'card-favorite inline'}
          title={entity.favorite ? 'Убрать из избранного' : 'В избранное'}
          aria-pressed={entity.favorite === true}
          onClick={() =>
            void saveEntity({ kind, entityId: entity.id, favorite: !entity.favorite }).catch((caught) =>
              toast.error(describeCallableError(caught)),
            )
          }
        >
          {entity.favorite ? '★' : '☆'}
        </button>
        <h2>{entity.name}</h2>
        {entity.status === 'published' && <span className="card-api on">● в API</span>}
        {entity.version > 0 && <span className="muted small">версия {entity.version}</span>}
      </div>

      <StatusCard status={status} onFix={onFix} />

      <section id="viewer" className={isModel ? 'studio' : undefined}>
        {!isModel && <h3>Проверить анимацию на модели</h3>}

        {isStatic && (
          <div className="row wrap viewer-host">
            <button
              type="button"
              onClick={() => void onAutoRig()}
              disabled={working !== null || (entity as ModelDoc).autoRig === true}
            >
              {working === 'autorig'
                ? 'Запускаю…'
                : (entity as ModelDoc).autoRig
                  ? 'Базовый риг добавляется…'
                  : 'Добавить базовый риг'}
            </button>
            <span className="muted small">
              В модели нет скелета. Сервис подгонит под её силуэт скелет Mixamo (62 кости) и привяжет к нему
              меш — после этого на ней играют анимации Mixamo и остальные через перенос. Риг автоматический:
              для стоящей фигуры в T- или A-позе; проверьте на анимации.
            </span>
          </div>
        )}

        {rigNeedsFixing && (
          <div className="row wrap viewer-host">
            <button type="button" onClick={() => void onAdoptRig()} disabled={working !== null}>
              {working === 'adopt' ? 'Определяю…' : 'Определить риг по скелету'}
            </button>
            <span className="muted small">
              {entity.rigId
                ? `Кости файла не подходят к риге «${rig?.name ?? entity.rigId}». `
                : ''}
              В файле уже есть скелет ({entity.metadata?.boneNames.length} костей): сервис найдёт риг с
              теми же костями или создаст его из этого скелета.
            </span>
          </div>
        )}

        {kind === 'animations' && (
          <div className="row wrap viewer-host">
            <label htmlFor="host">Проиграть на модели</label>
            <select id="host" value={hostModelId} onChange={(e) => {
                setHostChosen(true);
                setHostModelId(e.target.value);
              }}>
              <option value="">только файл анимации</option>
              {sameRigModels.length > 0 && (
                <optgroup label="Тот же риг — как в приложении">
                  {sameRigModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherModels.length > 0 && (
                <optgroup label="Другие скелеты — перенос, только предпросмотр">
                  {otherModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name} · {rigs.find((r) => r.id === model.rigId)?.name ?? 'без скелета'}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <span className="muted small">
              Тот же риг: {sameRigModels.length}, другие скелеты: {otherModels.length}.
            </span>
            <label className="choice">
              <input
                type="checkbox"
                checked={previewEffects.includes('holo_glitch')}
                onChange={(e) => setPreviewEffects(e.target.checked ? ['holo_glitch'] : [])}
                disabled={!hostUrl}
              />
              голо-глитч
            </label>
          </div>
        )}

        {isModel && <h3 className="studio-title">Посмотреть модель</h3>}
        <div className={isModel ? 'studio-stage' : undefined}>
        <ErrorBoundary label="Просмотр">
          <Viewer
            modelUrl={kind === 'animations' && hostUrl ? hostUrl : canonicalUrl}
            {...(kind === 'animations' && hostUrl ? { animationUrl: canonicalUrl } : {})}
            {...(kind === 'models' && guestUrl ? { animationUrl: guestUrl } : {})}
            effects={{
              holoGlitch: previewEffects.includes('holo_glitch'),
              settings: glitch,
              showZones,
              rain: rainShown,
              shimmer: shimmerPreview ? shimmer : null,
              style,
              wireframe: wirePreview ? wire : null,
            }}
            {...(isModel ? { onEffectState: setEffectState, probe } : {})}
            placeholder={
              // «Ждём» only while something is actually coming (11 §11.5): a
              // failed conversion leaves the record at `error`, not `pending`.
              entity.validation.status === 'error'
                ? 'Модель не получилась — причина ниже, в разделе «Проверка»'
                : entity.draftFiles.source
                  ? 'Ждём конвертацию — превью строится по каноническому GLB'
                  : 'Файл не загружен'
            }
            {...(isModel && entity.currentUploadId
              ? {
                  onThumbnail: async (blob: Blob) => {
                    await uploadThumbnail(kind, entity.id, entity.currentUploadId as string, blob);
                    toast.success('Превью снято.');
                  },
                }
              : {})}
          />
        </ErrorBoundary>
        </div>

        {isModel && (
          <aside className="studio-panel">
            <div className="tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'animations'}
                className={panelTab === 'animations' ? 'on' : ''}
                onClick={() => setPanelTab('animations')}
              >
                Анимации <span className="count">{compatibleAnimations.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'effects'}
                className={panelTab === 'effects' ? 'on' : ''}
                onClick={() => setPanelTab('effects')}
              >
                Эффекты
                {effectState.status === 'computing' ? (
                  <span className="count">{Math.round(effectState.progress * 100)}%</span>
                ) : (entity as ModelDoc).enabledEffects?.includes('holo_glitch') ? (
                  <span className="dot" title="Включён для приложения" />
                ) : null}
              </button>
              <button type="button" role="tab" aria-selected={panelTab === 'publish'} className={panelTab === 'publish' ? 'on' : ''}
                      onClick={() => setPanelTab('publish')}>Публикация</button>
              <button type="button" role="tab" aria-selected={panelTab === 'props'} className={panelTab === 'props' ? 'on' : ''}
                      onClick={() => setPanelTab('props')}>Свойства</button>
            </div>
            <div className="studio-panel-body">
              {panelTab === 'publish' && (
                <>
                  <PublishPanel kind={kind} entity={entity} />
                  <EmbeddedAnimations model={entity as ModelDoc} animations={embeddedAnimations} />
                </>
              )}
              {panelTab === 'props' && (
                <div className="props-tab">
                  {entity.metadata && <ModelScale model={entity as ModelDoc} />}
                  {more}
                </div>
              )}
              {panelTab === 'effects' && <FxStudioLink model={entity as ModelDoc} />}
              {panelTab === 'effects' && (
                <StylePanel modelId={entity.id} settings={style} onSettings={setEditedStyle} />
              )}
              {panelTab === 'animations' && (
                <AnimationReviewList
                  modelId={entity.id}
                  modelRigId={entity.rigId}
                  modelPublished={entity.status === 'published'}
                  animations={compatibleAnimations}
                  nativeIds={nativeAnimationIds}
                  rigs={rigs}
                  verdicts={verdicts}
                  selectedId={guestAnimationId}
                  onSelect={setGuestAnimationId}
                />
              )}
              {panelTab === 'effects' && (
                <EffectPanel
                  modelId={entity.id}
                  enabledForApp={(entity as ModelDoc).enabledEffects?.includes('holo_glitch') ?? false}
                  preview={previewEffects.includes('holo_glitch')}
                  onPreview={(on) => setPreviewEffects(on ? ['holo_glitch'] : [])}
                  settings={glitch}
                  onSettings={setEditedGlitch}
                  state={effectState}
                  showZones={showZones}
                  onShowZones={setShowZones}
                  probe={probe}
                  onProbe={setProbe}
                />
              )}
              {panelTab === 'effects' && (
                <ShimmerPanel
                  modelId={entity.id}
                  enabledForApp={(entity as ModelDoc).enabledEffects?.includes('holo_shimmer') ?? false}
                  preview={shimmerPreview}
                  onPreview={setShimmerPreview}
                  settings={shimmer}
                  onSettings={setEditedShimmer}
                />
              )}
              {panelTab === 'effects' && (
                <RainPanel
                  modelId={entity.id}
                  enabledForApp={(entity as ModelDoc).enabledEffects?.includes('holo_rain') ?? false}
                  preview={rainPreview}
                  onPreview={setRainPreview}
                  settings={rain}
                  onSettings={setEditedRain}
                  signal={rainSignal}
                  onSignal={setRainSignal}
                />
              )}
              {panelTab === 'effects' && (
                <WireframePanel
                  modelId={entity.id}
                  enabledForApp={(entity as ModelDoc).enabledEffects?.includes('holo_wireframe') ?? false}
                  preview={wirePreview}
                  onPreview={setWirePreview}
                  settings={wire}
                  onSettings={setEditedWire}
                />
              )}
            </div>
          </aside>
        )}
      </section>

      {!isModel && <PublishPanel kind={kind} entity={entity} />}

      {!isModel && (
      <details
        id="more"
        className="more"
        open={moreOpen}
        onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>Подробности и дополнительные действия</summary>
        {more}
      </details>
      )}
    </main>
  );
}
