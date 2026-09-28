/**
 * Which bone of one humanoid skeleton is which bone of another (preview only).
 *
 * Rig compatibility is exact bone names (04 §4.6), and that is what the phone
 * relies on. The console's viewer also plays an animation on a model of
 * another skeleton — a Mixamo walk on a UE5 mannequin — by moving each target
 * bone as its counterpart moves. This table is the "counterpart": the
 * standard humanoid bones under the names Mixamo, Unreal (UE4/UE5) and
 * Blender's Rigify give them.
 *
 * Names are compared as three.js holds them: its glTF loader strips `:`, `.`,
 * `[`, `]` and `/` (PropertyBinding.sanitizeNodeName), so `mixamorig:Hips`
 * arrives as `mixamorigHips` and `DEF-upper_arm.L` as `DEF-upper_armL`.
 */

/** `mixamorig:LeftArm`, `mixamorigLeftArm`, `mixamorig1:LeftArm` -> `leftarm`. */
export function normalizeBoneName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^mixamorig\d*:?/, '')
    .replace(/[^a-z0-9]/g, '');
}

const BODY: Record<string, string[]> = {
  hips: ['hips', 'pelvis', 'defspine'],
  spine: ['spine', 'spine01', 'defspine001'],
  chest: ['spine1', 'spine02', 'defspine002'],
  upperchest: ['spine2', 'spine03', 'defspine003'],
  neck: ['neck', 'neck01', 'defspine004'],
  head: ['head', 'defspine006'],
};

/** Per side: [key, Mixamo, UE, Rigify], `%` for the side. */
const SIDED: [string, string, string, string][] = [
  ['shoulder', '%shoulder', 'clavicle_%', 'def-shoulder.%'],
  ['upperarm', '%arm', 'upperarm_%', 'def-upper_arm.%'],
  ['lowerarm', '%forearm', 'lowerarm_%', 'def-forearm.%'],
  ['hand', '%hand', 'hand_%', 'def-hand.%'],
  ['upperleg', '%upleg', 'thigh_%', 'def-thigh.%'],
  ['lowerleg', '%leg', 'calf_%', 'def-shin.%'],
  ['foot', '%foot', 'foot_%', 'def-foot.%'],
  ['toes', '%toebase', 'ball_%', 'def-toe.%'],
];

const FINGERS: [string, string, string][] = [
  ['thumb', 'thumb', 'thumb'],
  ['index', 'index', 'f_index'],
  ['middle', 'middle', 'f_middle'],
  ['ring', 'ring', 'f_ring'],
  ['pinky', 'pinky', 'f_pinky'],
];

function buildTable(): Map<string, string> {
  const table = new Map<string, string>();
  const add = (key: string, names: string[]) => {
    for (const name of names) table.set(normalizeBoneName(name), key);
  };
  for (const [key, names] of Object.entries(BODY)) add(key, names);
  for (const [side, mixamoSide, short] of [
    ['l', 'left', 'l'],
    ['r', 'right', 'r'],
  ] as const) {
    for (const [key, mixamo, ue, rigify] of SIDED) {
      add(`${side}_${key}`, [
        mixamo.replace('%', mixamoSide),
        ue.replace('%', short),
        rigify.replace('%', short.toUpperCase()),
      ]);
    }
    for (const [finger, ue, rigify] of FINGERS) {
      for (const joint of [1, 2, 3]) {
        add(`${side}_${finger}${joint}`, [
          `${mixamoSide}hand${finger}${joint}`,
          `${ue}_0${joint}_${short}`,
          `def-${rigify}.0${joint}.${short.toUpperCase()}`,
        ]);
      }
    }
  }
  return table;
}

const TABLE = buildTable();

/** The standard humanoid bone a name is, or `null`. */
export function humanoidKey(name: string): string | null {
  return TABLE.get(normalizeBoneName(name)) ?? null;
}

/**
 * Target bone -> source bone, for every target bone that has one.
 *
 * The same name first — two Mixamo files, or a model and an animation made
 * on the same rig, match bone for bone — then the humanoid role.
 */
export function mapSkeleton(targetBones: readonly string[], sourceBones: readonly string[]): Map<string, string> {
  const byName = new Map(sourceBones.map((bone) => [bone, bone]));
  const byNormal = new Map(sourceBones.map((bone) => [normalizeBoneName(bone), bone]));
  const byKey = new Map<string, string>();
  for (const bone of sourceBones) {
    const key = humanoidKey(bone);
    if (key && !byKey.has(key)) byKey.set(key, bone);
  }

  const mapping = new Map<string, string>();
  for (const target of targetBones) {
    const same = byName.get(target) ?? byNormal.get(normalizeBoneName(target));
    if (same) {
      mapping.set(target, same);
      continue;
    }
    const key = humanoidKey(target);
    const source = key ? byKey.get(key) : undefined;
    if (source) mapping.set(target, source);
  }
  return mapping;
}
