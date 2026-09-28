import { useState } from 'react';

import {
  describePublishChange,
  publishBlockers,
  shortHash,
  type AnimationDoc,
  type EntityKind,
  type FileChange,
  type ModelDoc,
  type RuntimeFormat,
} from '@holo/shared';

import { ConfirmDialog } from './ConfirmDialog';
import { publish, unpublish } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { OUTPUT_FORMATS } from '../lib/config';
import { useToast } from '../lib/toast';

const CHANGE_LABEL: Record<FileChange, string> = {
  added: 'добавится',
  replaced: 'заменится',
  removed: 'уберётся',
  unchanged: 'без изменений',
};

const ROLE_LABEL: Record<string, string> = {
  canonical: 'канонический GLB',
  thumbnail: 'превью',
  glb: 'выход · glb',
  usdz: 'выход · usdz',
  fbx: 'выход · fbx',
  obj: 'выход · obj (.zip)',
};

/**
 * 06 §6.3 — the publish flow.
 *
 * The button is disabled with every unmet requirement listed, and the
 * confirmation shows what will actually change: the version, and which files
 * move, by hash. The hashes are the one thing an operator cannot check by
 * looking at the model.
 */
export function PublishPanel({
  kind,
  entity,
}: {
  kind: EntityKind;
  entity: ModelDoc | AnimationDoc;
}) {
  const toast = useToast();
  const [confirming, setConfirming] = useState<'publish' | 'unpublish' | null>(null);
  const [busy, setBusy] = useState(false);

  const blockers = publishBlockers({
    kind,
    files: entity.draftFiles,
    rigId: entity.rigId,
    fileBones: entity.metadata?.boneNames ?? null,
    validation: entity.validation,
    requiredFormats: OUTPUT_FORMATS as RuntimeFormat[],
    ...(kind === 'animations' ? { command: (entity as AnimationDoc).command } : {}),
    // Command uniqueness is decided server-side against published animations
    // on the rig; the client cannot see them all (03 §3.5).
    entityId: entity.id,
  });

  const diff = describePublishChange(entity.version, entity.draftFiles, entity.publishedFiles);
  const moving = diff.entries.filter((entry) => entry.change !== 'unchanged');

  async function run(action: 'publish' | 'unpublish') {
    setBusy(true);
    try {
      if (action === 'publish') {
        const response = await publish({ kind, entityId: entity.id });
        toast.success(
          response.data.contentChanged
            ? `Опубликовано: версия ${response.data.version}, каталог v${response.data.catalogVersion}. На телефоне — после следующей синхронизации.`
            : `Опубликовано без новой версии — содержимое не изменилось. Каталог v${response.data.catalogVersion}.`,
        );
      } else {
        const response = await unpublish({ kind, entityId: entity.id });
        toast.success(
          `Снято с публикации, каталог v${response.data.catalogVersion}. Уже скачанные файлы продолжат работать.`,
        );
      }
      setConfirming(null);
    } catch (caught) {
      toast.error(describeCallableError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="publish">
      <h3>Публикация</h3>

      {blockers.length > 0 ? (
        <>
          <p className="muted small">Чтобы опубликовать, нужно закрыть {blockers.length}:</p>
          <ul className="issues">
            {blockers.map((blocker, index) => (
              <li key={index} className="issue issue-error">
                {blocker.code && <code>{blocker.code}</code>} {blocker.message}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted small">
          {entity.status === 'published'
            ? moving.length === 0
              ? 'Опубликовано, черновик совпадает с опубликованным.'
              : `В черновике изменилось файлов: ${moving.length}.`
            : 'Все требования выполнены.'}
        </p>
      )}

      <div className="row wrap">
        <button
          type="button"
          onClick={() => setConfirming('publish')}
          disabled={blockers.length > 0}
          title={blockers.length > 0 ? blockers.map((b) => b.message).join('\n') : undefined}
        >
          {entity.status === 'published' ? 'Опубликовать снова' : 'Опубликовать'}
        </button>

        {entity.status === 'published' && (
          <button type="button" className="secondary" onClick={() => setConfirming('unpublish')}>
            Снять с публикации
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirming === 'publish'}
        title="Опубликовать"
        confirmLabel="Опубликовать"
        busy={busy}
        onConfirm={() => void run('publish')}
        onCancel={() => setConfirming(null)}
      >
        <p className="version-move">
          версия <b>{diff.fromVersion || '—'}</b> → <b>{diff.toVersion}</b>
          {!diff.contentChanged && (
            <span className="muted small"> · содержимое не изменилось, версия та же</span>
          )}
        </p>

        <table className="files diff">
          <tbody>
            {diff.entries.map((entry) => (
              <tr key={entry.role} className={entry.change === 'unchanged' ? 'row-muted' : undefined}>
                <td>{ROLE_LABEL[entry.role] ?? entry.role}</td>
                <td className={`change change-${entry.change}`}>{CHANGE_LABEL[entry.change]}</td>
                <td>
                  {entry.change === 'replaced' ? (
                    <code className="hash">
                      {shortHash(entry.fromHash)} → {shortHash(entry.toHash)}
                    </code>
                  ) : (
                    <code className="hash">{shortHash(entry.toHash ?? entry.fromHash)}</code>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="muted small">На телефоне появится после следующей синхронизации.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming === 'unpublish'}
        title="Снять с публикации"
        confirmLabel="Снять"
        tone="danger"
        busy={busy}
        onConfirm={() => void run('unpublish')}
        onCancel={() => setConfirming(null)}
      >
        <p>Телефоны спрячут запись при следующей синхронизации.</p>
        <p className="muted small">
          Опубликованные файлы не удаляются — телефон, который качает прямо сейчас, не сломается,
          и уже скачанное продолжит работать.
        </p>
      </ConfirmDialog>
    </section>
  );
}
