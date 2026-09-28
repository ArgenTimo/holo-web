/**
 * Skeletons shared by many files, recognised by their bones (04 §4.6).
 *
 * Mixamo characters differ by a few bones — Medea adds eyes and sleeves,
 * the Pirate a cloak and hair — around the same 62. Made a rig each by the
 * exact-skeleton rule, four Mixamo characters were four rigs, and a Mixamo
 * animation fit one of them (the owner's pack, 2026-09-28). A file carrying
 * every bone of a standard skeleton gets that standard's rig; the extra bones
 * ride along (`BONES_EXTRA` is a warning). The lists are what the converter
 * leaves after dropping FBX end bones, measured on Maria (Mixamo) and the
 * Universal Animation Library (Unreal's UE5 mannequin, which the Universal
 * Base Characters share).
 */

import type { EntityKind } from './domain';
import type { NewRigInput } from './factories';

const MIXAMO_BONES: readonly string[] = [
  'mixamorig:Hips',
  'mixamorig:Spine',
  'mixamorig:Spine1',
  'mixamorig:Spine2',
  'mixamorig:Neck',
  'mixamorig:Head',
  'mixamorig:LeftShoulder',
  'mixamorig:LeftArm',
  'mixamorig:LeftForeArm',
  'mixamorig:LeftHand',
  'mixamorig:LeftHandThumb1',
  'mixamorig:LeftHandThumb2',
  'mixamorig:LeftHandThumb3',
  'mixamorig:LeftHandThumb4',
  'mixamorig:LeftHandIndex1',
  'mixamorig:LeftHandIndex2',
  'mixamorig:LeftHandIndex3',
  'mixamorig:LeftHandIndex4',
  'mixamorig:LeftHandMiddle1',
  'mixamorig:LeftHandMiddle2',
  'mixamorig:LeftHandMiddle3',
  'mixamorig:LeftHandMiddle4',
  'mixamorig:LeftHandRing1',
  'mixamorig:LeftHandRing2',
  'mixamorig:LeftHandRing3',
  'mixamorig:LeftHandRing4',
  'mixamorig:LeftHandPinky1',
  'mixamorig:LeftHandPinky2',
  'mixamorig:LeftHandPinky3',
  'mixamorig:LeftHandPinky4',
  'mixamorig:RightShoulder',
  'mixamorig:RightArm',
  'mixamorig:RightForeArm',
  'mixamorig:RightHand',
  'mixamorig:RightHandThumb1',
  'mixamorig:RightHandThumb2',
  'mixamorig:RightHandThumb3',
  'mixamorig:RightHandThumb4',
  'mixamorig:RightHandIndex1',
  'mixamorig:RightHandIndex2',
  'mixamorig:RightHandIndex3',
  'mixamorig:RightHandIndex4',
  'mixamorig:RightHandMiddle1',
  'mixamorig:RightHandMiddle2',
  'mixamorig:RightHandMiddle3',
  'mixamorig:RightHandMiddle4',
  'mixamorig:RightHandRing1',
  'mixamorig:RightHandRing2',
  'mixamorig:RightHandRing3',
  'mixamorig:RightHandRing4',
  'mixamorig:RightHandPinky1',
  'mixamorig:RightHandPinky2',
  'mixamorig:RightHandPinky3',
  'mixamorig:RightHandPinky4',
  'mixamorig:LeftUpLeg',
  'mixamorig:LeftLeg',
  'mixamorig:LeftFoot',
  'mixamorig:LeftToeBase',
  'mixamorig:RightUpLeg',
  'mixamorig:RightLeg',
  'mixamorig:RightFoot',
  'mixamorig:RightToeBase',
];

const UE5_MANNEQUIN_BONES: readonly string[] = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'Head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'index_01_l',
  'index_02_l',
  'index_03_l',
  'index_04_leaf_l',
  'middle_01_l',
  'middle_02_l',
  'middle_03_l',
  'middle_04_leaf_l',
  'pinky_01_l',
  'pinky_02_l',
  'pinky_03_l',
  'pinky_04_leaf_l',
  'ring_01_l',
  'ring_02_l',
  'ring_03_l',
  'ring_04_leaf_l',
  'thumb_01_l',
  'thumb_02_l',
  'thumb_03_l',
  'thumb_04_leaf_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'index_01_r',
  'index_02_r',
  'index_03_r',
  'index_04_leaf_r',
  'middle_01_r',
  'middle_02_r',
  'middle_03_r',
  'middle_04_leaf_r',
  'pinky_01_r',
  'pinky_02_r',
  'pinky_03_r',
  'pinky_04_leaf_r',
  'ring_01_r',
  'ring_02_r',
  'ring_03_r',
  'ring_04_leaf_r',
  'thumb_01_r',
  'thumb_02_r',
  'thumb_03_r',
  'thumb_04_leaf_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'ball_leaf_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
  'ball_leaf_r',
];

export interface StandardSkeleton {
  /** The rig id the standard is stored under: one rig per standard. */
  rigId: string;
  rig: NewRigInput;
}

export const STANDARD_SKELETONS: readonly StandardSkeleton[] = [
  {
    rigId: 'rig_std_mixamo',
    rig: {
      name: 'Mixamo',
      description:
        'Стандартный скелет Mixamo (mixamorig:*), 62 кости. Подходит любой персонаж и анимация с Mixamo; ' +
        'лишние кости персонажа (плащ, волосы) не мешают.',
      boneNames: [...MIXAMO_BONES],
      rootBone: 'mixamorig:Hips',
    },
  },
  {
    rigId: 'rig_std_ue5',
    rig: {
      name: 'Unreal Mannequin (UE5)',
      description:
        'Стандартный скелет манекена Unreal Engine 5 (root, pelvis, spine_01…), 65 костей. ' +
        'Universal Animation Library и Universal Base Characters — на нём.',
      boneNames: [...UE5_MANNEQUIN_BONES],
      rootBone: 'root',
    },
  },
];

/**
 * The standard skeleton a file is on, or `null`.
 *
 * A model must carry every bone of the standard; an animation may move only
 * standard bones — the same two directions as BONES_MISSING (04 §4.4).
 */
export function standardSkeletonFor(kind: EntityKind, fileBones: readonly string[]): StandardSkeleton | null {
  if (fileBones.length === 0) return null;
  const file = new Set(fileBones);
  for (const standard of STANDARD_SKELETONS) {
    const bones = new Set(standard.rig.boneNames);
    const fits =
      kind === 'models'
        ? standard.rig.boneNames.every((bone) => file.has(bone))
        : fileBones.every((bone) => bones.has(bone));
    if (fits) return standard;
  }
  return null;
}
