/**
 * The file names in a `.zip`, read from its central directory (11 §11.2).
 *
 * The upload page shows what an archive holds before sending it, so the
 * operator can pick which assets to add (archive.ts). Only the directory at
 * the end of the file is read — a 130 MB asset pack is not loaded to list
 * sixty names.
 */

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const ZIP64_END_LOCATOR = 0x07064b50;
const ZIP64_END = 0x06064b50;
/** The end record is 22 bytes plus a comment of at most 65535. */
const TAIL_BYTES = 22 + 65_535 + 20;

export class ZipListingError extends Error {}

async function bytesOf(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/**
 * @returns every entry's path, `/`-separated, directories left out.
 * @throws ZipListingError when the file is not a readable zip.
 */
export async function listZipEntries(file: Blob): Promise<string[]> {
  const tailStart = Math.max(0, file.size - TAIL_BYTES);
  const tail = await bytesOf(file, tailStart, file.size);

  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
    if (tail.getUint32(i, true) === END_OF_CENTRAL_DIRECTORY) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new ZipListingError('Не похоже на .zip: нет оглавления архива.');

  let count = tail.getUint16(eocd + 10, true);
  let size = tail.getUint32(eocd + 12, true);
  let offset = tail.getUint32(eocd + 16, true);

  // ZIP64: the 32-bit fields are saturated and the real values sit in a
  // second record the locator points at.
  if (offset === 0xffffffff || size === 0xffffffff || count === 0xffff) {
    const locator = eocd - 20;
    if (locator >= 0 && tail.getUint32(locator, true) === ZIP64_END_LOCATOR) {
      const recordAt = Number(tail.getBigUint64(locator + 8, true));
      const record = await bytesOf(file, recordAt, recordAt + 56);
      if (record.getUint32(0, true) !== ZIP64_END) throw new ZipListingError('Повреждённый ZIP64.');
      count = Number(record.getBigUint64(32, true));
      size = Number(record.getBigUint64(40, true));
      offset = Number(record.getBigUint64(48, true));
    }
  }

  const directory = await bytesOf(file, offset, offset + size);
  const utf8 = new TextDecoder('utf-8');
  // Names without the UTF-8 flag are CP437 by the spec; in practice they are
  // whatever the packer's locale was. Latin-1 keeps ASCII names intact.
  const latin1 = new TextDecoder('latin1');
  const names: string[] = [];
  let at = 0;
  for (let i = 0; i < count && at + 46 <= directory.byteLength; i += 1) {
    if (directory.getUint32(at, true) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new ZipListingError('Повреждённое оглавление архива.');
    }
    const flags = directory.getUint16(at + 8, true);
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    const raw = new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength);
    const name = (flags & 0x0800 ? utf8 : latin1).decode(raw).replaceAll('\\', '/');
    if (!name.endsWith('/')) names.push(name);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}
