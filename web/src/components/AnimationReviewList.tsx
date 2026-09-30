/**
 * The model page's animations, each with «подходит» / «не подходит» beside
 * its name (decision 0026).
 *
 * Approved ones lead the list: they are what the API serves for this model
 * (`/animations?model_id=`). Rejected ones sink to the bottom, greyed — kept,
 * not hidden, so the verdict can be seen and changed, and analysed later.
 * Clicking a verdict that is already set withdraws it.
 *
 * The model's own animations — the clips its file carried (11 §11.7) — are
 * the list; everything else, from other uploads and rigs, waits in a
 * separate «не родные» dropdown, closed until wanted (the owner, 2026-09-30).
 */

import { useMemo, useState } from 'react';

import type { AnimationDoc, ReviewVerdict, RigDoc } from '@holo/shared';
import { reviewRank } from '@holo/shared';

import { reviewAnimation } from '../lib/callables';
import { describeCallableError } from '../lib/errors';
import { useToast } from '../lib/toast';

interface Props {
  modelId: string;
  modelRigId: string | null;
  modelPublished: boolean;
  animations: AnimationDoc[];
  /** Animations made from this model's own file. */
  nativeIds: ReadonlySet<string>;
  rigs: RigDoc[];
  verdicts: Map<string, ReviewVerdict>;
  selectedId: string;
  onSelect: (animationId: string) => void;
}

export function AnimationReviewList({
  modelId,
  modelRigId,
  modelPublished,
  animations,
  nativeIds,
  rigs,
  verdicts,
  selectedId,
  onSelect,
}: Props) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [foreignOpen, setForeignOpen] = useState(false);
  // Shown at once, before the snapshot confirms it.
  const [pending, setPending] = useState<Map<string, ReviewVerdict | null>>(new Map());

  const verdictOf = (id: string): ReviewVerdict | null =>
    pending.has(id) ? (pending.get(id) ?? null) : (verdicts.get(id) ?? null);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return animations
      .filter((animation) => !needle || animation.name.toLowerCase().includes(needle))
      .map((animation) => {
        const verdict = pending.has(animation.id)
          ? (pending.get(animation.id) ?? null)
          : (verdicts.get(animation.id) ?? null);
        const sameRig = modelRigId !== null && animation.rigId === modelRigId;
        return { animation, verdict, sameRig, rank: reviewRank(verdict, sameRig) };
      })
      .sort((a, b) => a.rank - b.rank || a.animation.name.localeCompare(b.animation.name));
  }, [animations, verdicts, pending, search, modelRigId]);

  const approvedCount = animations.filter((animation) => verdictOf(animation.id) === 'approved').length;

  async function judge(animation: AnimationDoc, clicked: ReviewVerdict) {
    const next = verdictOf(animation.id) === clicked ? null : clicked;
    setPending((current) => new Map(current).set(animation.id, next));
    try {
      const { data } = await reviewAnimation({ modelId, animationId: animation.id, verdict: next });
      if (next === 'approved') {
        toast.success(
          data.catalogChanged
            ? `«${animation.name}» теперь отдаётся на API для этой модели.`
            : `«${animation.name}» одобрена. На API появится, когда модель и анимация опубликованы.`,
        );
      }
    } catch (error) {
      toast.error(describeCallableError(error));
    } finally {
      setPending((current) => {
        const out = new Map(current);
        out.delete(animation.id);
        return out;
      });
    }
  }

  if (animations.length === 0) return <p className="muted small">Анимаций пока нет.</p>;

  const nativeRows = rows.filter((row) => nativeIds.has(row.animation.id));
  const foreignRows = rows.filter((row) => !nativeIds.has(row.animation.id));
  const nativeTotal = animations.filter((animation) => nativeIds.has(animation.id)).length;
  // Opened for the operator when the wanted row is there: a search, the
  // animation playing now, or a model whose file carried no clips.
  const foreignShown =
    foreignOpen ||
    search.trim() !== '' ||
    nativeTotal === 0 ||
    foreignRows.some((row) => row.animation.id === selectedId);

  function renderRow({ animation, verdict, sameRig }: (typeof rows)[number]) {
    const rigName = rigs.find((r) => r.id === animation.rigId)?.name ?? 'без рига';
    const classes = ['review-row'];
    if (animation.id === selectedId) classes.push('selected');
    if (verdict === 'rejected') classes.push('rejected');
    return (
      <li key={animation.id} className={classes.join(' ')} aria-selected={animation.id === selectedId}>
        <button
          type="button"
          className={verdict === 'approved' ? 'verdict approve on' : 'verdict approve'}
          title={verdict === 'approved' ? 'Одобрено — нажмите, чтобы снять' : 'Подходит этой модели — отдавать на API'}
          aria-label={`Подходит: ${animation.name}`}
          aria-pressed={verdict === 'approved'}
          disabled={pending.has(animation.id)}
          onClick={() => void judge(animation, 'approved')}
        >
          ✓
        </button>
        <button
          type="button"
          className={verdict === 'rejected' ? 'verdict reject on' : 'verdict reject'}
          title={verdict === 'rejected' ? 'Отклонено — нажмите, чтобы снять' : 'Не подходит этой модели'}
          aria-label={`Не подходит: ${animation.name}`}
          aria-pressed={verdict === 'rejected'}
          disabled={pending.has(animation.id)}
          onClick={() => void judge(animation, 'rejected')}
        >
          ✕
        </button>
        <button type="button" className="review-name" onClick={() => onSelect(animation.id)}>
          {animation.name}
          <span className="muted small">
            {sameRig ? ' · свой риг' : ` · ${rigName}, перенос`}
            {animation.status !== 'published' ? ' · черновик' : ''}
          </span>
        </button>
      </li>
    );
  }

  return (
    <div className="review-list">
      <div className="row wrap review-list-head">
        <input
          type="search"
          placeholder="Найти анимацию"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Найти анимацию"
        />
        <span className="muted small">
          Одобрено для API: {approvedCount}
          {!modelPublished && approvedCount > 0 ? ' · модель не опубликована' : ''}
        </span>
      </div>
      <ul role="listbox" aria-label="Анимации для проверки">
        <li className={selectedId === '' ? 'review-row selected' : 'review-row'}>
          <span className="verdict-spacer" aria-hidden="true" />
          <button type="button" className="review-name" onClick={() => onSelect('')}>
            без анимации
          </button>
        </li>
        {nativeRows.map(renderRow)}
        {nativeTotal === 0 && <li className="muted small review-note">В файле модели анимаций нет.</li>}
      </ul>
      {foreignRows.length > 0 || foreignShown ? (
        <div className={foreignShown ? 'review-foreign open' : 'review-foreign'}>
          <button
            type="button"
            className="review-foreign-toggle"
            aria-expanded={foreignShown}
            onClick={() => setForeignOpen(!foreignShown)}
          >
            <span aria-hidden="true">{foreignShown ? '▾' : '▸'}</span> Не родные анимации
            <span className="count">{foreignRows.length}</span>
          </button>
          {foreignShown && (
            <ul role="listbox" aria-label="Не родные анимации">
              {foreignRows.map(renderRow)}
              {foreignRows.length === 0 && <li className="muted small review-note">Ничего не найдено.</li>}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
