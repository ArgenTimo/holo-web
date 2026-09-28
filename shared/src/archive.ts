/**
 * What an uploaded archive holds, as the operator should see it (11 §11.2).
 *
 * Asset packs ship one character several times — `.fbx` for Unity, `.gltf`
 * for Godot and Unreal — and put many assets in one `.zip`: two characters,
 * eight hairstyles, each in three engines' folders (the "Universal Base
 * Characters" pack, 2026-09-28). Files are grouped by name, one group per
 * asset, and one file per group is converted. The web client groups the
 * archive before upload so the operator can pick; the converter groups it
 * again to find the file picked. Both use this, so they agree.
 */

import type { SourceFormat } from './domain';

/** Files the converter opens as a model or animation. */
export const MODEL_FILE_FORMATS = ['glb', 'gltf', 'fbx', 'blend', 'usdz', 'obj'] as const;

/** Archives unpacked inside an archive, or uploaded as one (`unar`, `7z`). */
export const NESTED_ARCHIVE_FORMATS = ['zip', 'rar', '7z'] as const;

/**
 * Which file of a group is converted, best first. glTF carries materials as
 * PBR and references textures by relative path; FBX embeds or points at
 * absolute paths from the author's disk; OBJ carries no skeleton.
 */
const PREFERENCE: readonly string[] = ['glb', 'gltf', 'fbx', 'blend', 'usdz', 'obj'];

export interface ArchiveFile {
  /** Path inside the archive, `/`-separated. */
  path: string;
  format: SourceFormat;
}

export interface ArchiveGroup {
  /** Lower-cased file name without extension: what the files have in common. */
  key: string;
  /** The file name without extension, as written: the record's default name. */
  name: string;
  files: ArchiveFile[];
  /** The file converted when this group is chosen. */
  preferred: ArchiveFile;
  /**
   * Likely an attachment rather than a character — hair, brows, props — so
   * the upload page leaves it unticked. A guess from folder and file names;
   * the operator decides.
   */
  looksLikeAttachment: boolean;
}

function extensionOf(path: string): string {
  const base = path.split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
}

function stemOf(path: string): string {
  const base = path.split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot === -1 ? base : base.slice(0, dot);
}

/** Editor and archiver droppings, never assets. */
function isJunk(path: string): boolean {
  return path.split('/').some((part) => part === '__MACOSX' || part.startsWith('._') || part === '.DS_Store');
}

const ATTACHMENT = /(^|[\s/_\-(])(hair|hairstyles?|eyebrows?|brows?|beard|eyelash(es)?|accessor(y|ies)|attachments?|props?|weapons?)([\s/_\-).]|$)/i;

export function isModelFile(path: string): boolean {
  return (MODEL_FILE_FORMATS as readonly string[]).includes(extensionOf(path)) && !isJunk(path);
}

export function isNestedArchive(path: string): boolean {
  return (NESTED_ARCHIVE_FORMATS as readonly string[]).includes(extensionOf(path)) && !isJunk(path);
}

/** The model files in `paths`, grouped by asset, in a stable order. */
export function groupModelFiles(paths: readonly string[]): ArchiveGroup[] {
  const groups = new Map<string, ArchiveFile[]>();
  for (const path of paths) {
    if (!isModelFile(path)) continue;
    const key = stemOf(path).toLowerCase();
    const list = groups.get(key) ?? [];
    list.push({ path, format: extensionOf(path) as SourceFormat });
    groups.set(key, list);
  }

  return [...groups.entries()]
    .map(([key, files]) => {
      const ranked = [...files].sort(
        (a, b) =>
          PREFERENCE.indexOf(a.format) - PREFERENCE.indexOf(b.format) ||
          a.path.length - b.path.length ||
          a.path.localeCompare(b.path),
      );
      const preferred = ranked[0] as ArchiveFile;
      return {
        key,
        name: stemOf(preferred.path),
        files: ranked,
        preferred,
        looksLikeAttachment: files.every((file) => ATTACHMENT.test(file.path)),
      };
    })
    .sort((a, b) => Number(a.looksLikeAttachment) - Number(b.looksLikeAttachment) || a.key.localeCompare(b.key));
}

/**
 * The file to convert for `entry` — a group key or a file path — or, with no
 * entry, the only group there is. `null` when the choice is not the
 * archive's to make: several groups and nothing chosen, or an entry that is
 * not there.
 */
export function pickArchiveFile(groups: readonly ArchiveGroup[], entry: string | null): ArchiveFile | null {
  if (entry) {
    const wanted = entry.toLowerCase();
    for (const group of groups) {
      if (group.key === wanted) return group.preferred;
      const file = group.files.find((candidate) => candidate.path.toLowerCase() === wanted);
      if (file) return file;
    }
    return null;
  }
  return groups.length === 1 ? (groups[0] as ArchiveGroup).preferred : null;
}
