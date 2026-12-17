/** Limits for a DOCX before it is unpacked (zip-bomb guard). A real Word file is far below both. */
export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

export interface ZipSummary {
  entries: number;
  uncompressedBytes: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const EOCD_MIN_SIZE = 22;

/**
 * Reads a ZIP's central directory (its table of contents) without unpacking anything, and returns
 * the entry count and the total uncompressed size the archive declares. Returns null for anything
 * that isn't a well-formed, non-ZIP64 archive.
 *
 * Declared sizes can lie; the extracted-text cap is the second guard.
 */
export function inspectZip(bytes: Buffer): ZipSummary | null {
  // The end-of-central-directory record is the last 22 bytes plus an optional comment of up to 64 KiB.
  const searchFrom = Math.max(0, bytes.length - EOCD_MIN_SIZE - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - EOCD_MIN_SIZE; i >= searchFrom; i--) {
    if (bytes.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const entries = bytes.readUInt16LE(eocd + 10);
  const directorySize = bytes.readUInt32LE(eocd + 12);
  const directoryOffset = bytes.readUInt32LE(eocd + 16);
  // 0xFFFF / 0xFFFFFFFF mean the real values are in a ZIP64 record. No Word file needs ZIP64.
  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) return null;
  if (directoryOffset + directorySize > eocd) return null;

  let offset = directoryOffset;
  let uncompressedBytes = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > eocd || bytes.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE) return null;
    const uncompressed = bytes.readUInt32LE(offset + 24);
    if (uncompressed === 0xffffffff) return null;
    uncompressedBytes += uncompressed;
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, uncompressedBytes };
}
