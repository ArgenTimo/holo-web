/**
 * Duplicates, by full content hash (decision 0032).
 *
 * Two keys, both SHA-256 over every byte:
 *
 * - **An upload**: the source file's hash plus which asset of it the record
 *   is. An archive holding several models is one file behind several records
 *   (`archive.ts`), on purpose — those are not duplicates of one another.
 * - **A clip inside a model**: the extracted clip's canonical GLB. The
 *   converter's extraction writes the skeleton and the clip only, so the same
 *   clip carried by two models comes out byte-identical.
 *
 * Nothing here compares names, sizes or "similar" geometry: a duplicate is the
 * same bytes, nothing less.
 */

import type { AnimationDoc, EntityStatus, FileRef, ModelDoc } from './domain';

type Entity = Pick<ModelDoc | AnimationDoc, 'id' | 'status' | 'version' | 'createdAt'> & {
  draftFiles: { source?: FileRef; canonical?: FileRef; thumbnail?: FileRef };
  publishedFiles: unknown;
  archiveEntry?: string | null;
  favorite?: boolean;
  sourceModelId?: string | null;
};

/** The upload's key: source hash and asset; `null` before the file landed. */
export function sourceKey(entity: Pick<Entity, 'draftFiles' | 'archiveEntry'>): string | null {
  const hash = entity.draftFiles.source?.contentHash;
  return hash ? `${hash}|${entity.archiveEntry ?? ''}` : null;
}

/** The clip's key: its canonical GLB's hash. */
export function clipKey(entity: Pick<Entity, 'draftFiles'>): string | null {
  return entity.draftFiles.canonical?.contentHash ?? null;
}

/** Only a record that was never published may be deleted (`deleteEntity`). */
export function isDeletable(entity: Pick<Entity, 'status' | 'version' | 'publishedFiles'>): boolean {
  return entity.version === 0 && entity.status === 'draft' && !entity.publishedFiles;
}

const STATUS_RANK: Record<EntityStatus, number> = { published: 0, unpublished: 1, draft: 2 };

/**
 * Which copy stays: the one the app may already know (published, then once
 * published), then the one the operator has worked on (approvals, favourite,
 * thumbnail), then a model's own clip over one from elsewhere, then the
 * oldest — its id is the one links have pointed at longest.
 */
export function keeperOrder<T extends Entity>(a: T, b: T, approvals: (id: string) => number = () => 0): number {
  return (
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    b.version - a.version ||
    approvals(b.id) - approvals(a.id) ||
    Number(b.favorite === true) - Number(a.favorite === true) ||
    Number(Boolean(b.draftFiles.thumbnail)) - Number(Boolean(a.draftFiles.thumbnail)) ||
    a.createdAt.toMillis() - b.createdAt.toMillis() ||
    a.id.localeCompare(b.id)
  );
}

export interface DuplicateGroup<T> {
  key: string;
  keep: T;
  /** Copies that go. */
  drop: T[];
  /** Copies that would go but were published once: kept, reported. */
  blocked: T[];
}

/** Groups records by a key and picks, in each group of two or more, the one that stays. */
export function planDuplicates<T extends Entity>(
  entities: readonly T[],
  keyOf: (entity: T) => string | null,
  approvals?: (id: string) => number,
): DuplicateGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const entity of entities) {
    const key = keyOf(entity);
    if (key === null) continue;
    const list = groups.get(key);
    if (list) list.push(entity);
    else groups.set(key, [entity]);
  }
  const plan: DuplicateGroup<T>[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const [keep, ...rest] = [...list].sort((a, b) => keeperOrder(a, b, approvals));
    plan.push({
      key,
      keep: keep as T,
      drop: rest.filter(isDeletable),
      blocked: rest.filter((entity) => !isDeletable(entity)),
    });
  }
  return plan;
}

/** Models a clip belongs to: the one it was cut from and every other that carried it. */
export function clipModels(animation: Pick<AnimationDoc, 'sourceModelId' | 'alsoInModelIds'>): string[] {
  const ids = [animation.sourceModelId ?? null, ...(animation.alsoInModelIds ?? [])].filter(
    (id): id is string => typeof id === 'string' && id !== '',
  );
  return [...new Set(ids)];
}
