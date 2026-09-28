/**
 * Recognising a skeleton the service already knows (04 §4.6).
 *
 * A file that arrives rigged carries its bone names; the rig record is only a
 * name for that set. Asking the operator to type or pick it again — and
 * getting `BONES_MISSING` for choosing the sample rig — is what this replaces.
 */

import type { EntityKind, RigDoc } from './domain';
import type { NewRigInput } from './factories';
import { commandFromClipName } from './validation';

/**
 * The rig a converted file belongs to, or `null` when none fits.
 *
 * - A **model** is a skeleton: it matches a rig with exactly its bone set.
 *   A rig that is merely a subset (the 5-bone sample inside a 222-bone Rigify
 *   character) would pass `BONES_MISSING`, but it is not the same skeleton,
 *   and an animation made for the big one would not fit the next model given
 *   the small one. No exact match means a new rig (`rigFromBones`).
 * - An **animation** moves some of a skeleton's bones: it matches a rig that
 *   has every bone it moves. Of several, the smallest — the most specific.
 *   No match leaves it without a rig: a rig is never made from an animation,
 *   whose file names only the bones it moves.
 */
export function findRigFor(
  kind: EntityKind,
  fileBones: readonly string[],
  rigs: readonly RigDoc[],
): RigDoc | null {
  if (fileBones.length === 0) return null;
  const file = new Set(fileBones);

  if (kind === 'models') {
    return (
      rigs.find(
        (rig) => rig.boneNames.length === file.size && rig.boneNames.every((bone) => file.has(bone)),
      ) ?? null
    );
  }

  const fitting = rigs.filter((rig) => {
    const bones = new Set(rig.boneNames);
    return fileBones.every((bone) => bones.has(bone));
  });
  fitting.sort((a, b) => a.boneNames.length - b.boneNames.length);
  return fitting[0] ?? null;
}

/**
 * The root a bone list most likely has, when the file's hierarchy did not say
 * (`GlbInspection.rootBone`). `root` and `Hips` are what the common rigs call
 * it; Mixamo writes `mixamorig:Hips`, so the part after a `:` or `|` counts.
 */
export function likelyRootBone(bones: readonly string[]): string {
  return namedRootBone(bones) ?? bones[0] ?? '';
}

/** The bone named like a root — `root`, `Hips`, `mixamorig:Hips` — or `null`. */
export function namedRootBone(bones: readonly string[]): string | null {
  const bare = (bone: string) => (bone.split(/[:|]/).pop() ?? bone).toLowerCase();
  for (const name of ['root', 'hips', 'pelvis', 'armature']) {
    const found = bones.find((bone) => bare(bone) === name);
    if (found) return found;
  }
  return null;
}

/** A rig made from a converted model's own skeleton. */
export function rigFromBones(
  sourceName: string,
  bones: readonly string[],
  rootBone: string | null,
): NewRigInput {
  return {
    name: `Скелет «${sourceName}»`,
    description:
      `Создан автоматически из скелета модели «${sourceName}»: ${bones.length} костей. ` +
      'Анимации для неё должны быть сделаны на этом же скелете.',
    boneNames: [...bones],
    rootBone: rootBone && bones.includes(rootBone) ? rootBone : likelyRootBone(bones),
  };
}

/**
 * A command per clip, none of them in `taken` and none repeated.
 *
 * `commandFromClipName` gives `idle` for `Idle`; a second model's `Idle` on
 * the same rig would get the same one and could not be published beside the
 * first (03 §3.5 invariant 3), so it becomes `idle_2`. Mixamo names every clip
 * `mixamo.com`: those become `mixamo_com`, `mixamo_com_2`… — valid, and
 * obviously in need of a better name.
 */
export function commandsForClips(
  clipNames: readonly string[],
  taken: ReadonlySet<string>,
): Map<string, string> {
  const used = new Set(taken);
  const out = new Map<string, string>();
  for (const clip of clipNames) {
    const base = commandFromClipName(clip) ?? 'clip';
    let command = base;
    for (let n = 2; used.has(command); n += 1) command = `${base.slice(0, 36)}_${n}`;
    used.add(command);
    out.set(clip, command);
  }
  return out;
}
