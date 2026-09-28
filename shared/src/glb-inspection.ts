/**
 * What reading a canonical GLB yields (04 §4.3).
 *
 * The types live here and the implementation lives in the converter worker,
 * which is the only place that needs a glTF parser. Validation (§4.4) is a pure
 * function of this shape, so it can stay in `shared` where the web UI and the
 * functions can both reach it without pulling in a parser.
 */

export interface GlbClip {
  name: string;
  durationS: number;
}

export interface GlbInspection {
  triangleCount: number;
  /** Skin joints if there is a skin; otherwise the nodes the clips target. */
  boneNames: string[];
  clips: GlbClip[];
  /** Bounding-box height of the whole scene, in metres. */
  heightM: number;
  /** Largest edge of any texture, or `null` when there are none. */
  textureMaxSize: number | null;
  hasSkin: boolean;
  textureCount: number;
  /**
   * Textures the file points at but does not carry.
   *
   * In a canonical GLB this must be empty: the converter packs every image
   * before exporting (11 §11.6). A non-empty list is `TEXTURES_MISSING` and the
   * reason a model arrives white.
   */
  missingTextures: string[];
  /**
   * The skin's root joint — the one whose parent is not a joint — or `null`
   * for a file with no skin. What a rig made from this file is rooted at.
   */
  rootBone?: string | null;
}

export type GlbInspectionResult =
  | { ok: true; inspection: GlbInspection }
  /** The file points at texture files that are not in it (`TEXTURES_MISSING`). */
  | { ok: false; reason: 'textures-missing'; missingTextures: string[]; error: string }
  /** The file is not a readable glTF binary (`GLB_PARSE_FAILED`). */
  | { ok: false; reason: 'parse-failed'; error: string };
