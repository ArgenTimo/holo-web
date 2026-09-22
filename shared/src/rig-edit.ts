/**
 * What editing a rig's bone list would break (04 §4.6).
 *
 * "When a rig's `boneNames` is edited, every draft and published entity
 * referencing it is re-validated. A change that makes a **published** entity
 * fail `BONES_MISSING` is rejected with the list of affected entities."
 *
 * Published entities are judged against their `publishedSnapshot`, not their
 * draft: the snapshot describes the bytes the phone already has (03 §3.3).
 */

import type {
  AnimationDoc,
  EntityKind,
  ModelDoc,
  RigDoc,
} from './domain';

export interface AffectedEntity {
  kind: EntityKind;
  id: string;
  name: string;
  /** Rig bones the published model lacks, or bones the animation targets that the rig would lose. */
  bones: string[];
}

export interface RigEditImpact {
  /** Published entities that would fail `BONES_MISSING`. Non-empty means reject. */
  breaks: AffectedEntity[];
  /** Drafts that would start failing. Not a reason to reject; the operator is told. */
  warns: AffectedEntity[];
}

function modelImpact(
  doc: ModelDoc,
  nextBones: string[],
  usePublished: boolean,
): string[] {
  const metadata = usePublished ? doc.publishedSnapshot?.metadata : doc.metadata;
  if (!metadata) return [];
  const modelBones = new Set(metadata.boneNames);
  // A model must carry every bone the rig declares (decisions/0015).
  return nextBones.filter((bone) => !modelBones.has(bone));
}

function animationImpact(
  doc: AnimationDoc,
  nextBones: string[],
  usePublished: boolean,
): string[] {
  const metadata = usePublished ? doc.publishedSnapshot?.metadata : doc.metadata;
  if (!metadata) return [];
  const rigBones = new Set(nextBones);
  // An animation may target only bones the rig declares.
  return metadata.boneNames.filter((bone) => !rigBones.has(bone));
}

export interface RigEditInput {
  rig: RigDoc;
  nextBoneNames: string[];
  models: ModelDoc[];
  animations: AnimationDoc[];
}

export function rigEditImpact(input: RigEditInput): RigEditImpact {
  const breaks: AffectedEntity[] = [];
  const warns: AffectedEntity[] = [];

  for (const model of input.models) {
    if (model.rigId !== input.rig.id) continue;

    if (model.status === 'published') {
      const missing = modelImpact(model, input.nextBoneNames, true);
      if (missing.length > 0) {
        breaks.push({ kind: 'models', id: model.id, name: model.name, bones: missing });
        continue;
      }
    }

    const draftMissing = modelImpact(model, input.nextBoneNames, false);
    if (draftMissing.length > 0) {
      warns.push({ kind: 'models', id: model.id, name: model.name, bones: draftMissing });
    }
  }

  for (const animation of input.animations) {
    if (animation.rigId !== input.rig.id) continue;

    if (animation.status === 'published') {
      const outside = animationImpact(animation, input.nextBoneNames, true);
      if (outside.length > 0) {
        breaks.push({
          kind: 'animations',
          id: animation.id,
          name: animation.name,
          bones: outside,
        });
        continue;
      }
    }

    const draftOutside = animationImpact(animation, input.nextBoneNames, false);
    if (draftOutside.length > 0) {
      warns.push({
        kind: 'animations',
        id: animation.id,
        name: animation.name,
        bones: draftOutside,
      });
    }
  }

  return { breaks, warns };
}

/** One line per bone, as the operator pastes it (06 §6.1). */
export function parseBoneList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const line of text.split('\n')) {
    const name = line.trim();
    if (name === '') continue;
    // A duplicate bone name is meaningless — compatibility is by name — and
    // would make `bone_count` in the catalog disagree with reality.
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }

  return out;
}
