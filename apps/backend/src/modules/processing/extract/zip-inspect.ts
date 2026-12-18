import { inflateRawSync } from "node:zlib";

/** Limits for a DOCX before mammoth unpacks it (zip-bomb guard, D-40). A real Word file is far below both. */
export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

export interface ZipEntry {
  name: string;
  /** 0 = stored, 8 = deflate. */
  method: number;
  compressedSize: number;
  /** As declared by the archive; may be a lie. */
  declaredSize: number;
  localHeaderOffset: number;
}

export interface ZipSummary {
  entries: ZipEntry[];
  /** Sum of the declared uncompressed sizes. */
  declaredBytes: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;

/**
 * Reads a ZIP's central directory (its table of contents) without unpacking anything. Returns null
 * for anything that isn't a well-formed, non-ZIP64 archive.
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

  const count = bytes.readUInt16LE(eocd + 10);
  const directorySize = bytes.readUInt32LE(eocd + 12);
  const directoryOffset = bytes.readUInt32LE(eocd + 16);
  // 0xFFFF / 0xFFFFFFFF mean the real values are in a ZIP64 record. No Word file needs ZIP64.
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) return null;
  if (directoryOffset + directorySize > eocd) return null;

  const entries: ZipEntry[] = [];
  let declaredBytes = 0;
  let offset = directoryOffset;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > eocd || bytes.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE) return null;
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const declaredSize = bytes.readUInt32LE(offset + 24);
    if (compressedSize === 0xffffffff || declaredSize === 0xffffffff) return null;
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localHeaderOffset = bytes.readUInt32LE(offset + 42);
    if (offset + 46 + nameLength > eocd) return null;
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nameLength);
    entries.push({ name, method, compressedSize, declaredSize, localHeaderOffset });
    declaredBytes += declaredSize;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, declaredBytes };
}

/**
 * Unpacks every entry with a hard cap on the total output, and returns the real uncompressed size,
 * or "too-large" as soon as the entries together exceed `budget` bytes (the declared sizes can lie,
 * and JSZip only notices after unpacking an entry in full). Memory use is bounded by `budget`.
 * Returns null for an entry it can't read (bad header, unsupported method, corrupt data).
 */
export function measureZip(bytes: Buffer, zip: ZipSummary, budget: number): number | "too-large" | null {
  let total = 0;
  for (const entry of zip.entries) {
    const local = entry.localHeaderOffset;
    if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== LOCAL_HEADER_SIGNATURE) return null;
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const end = start + entry.compressedSize;
    if (end > bytes.length) return null;
    const data = bytes.subarray(start, end);

    let size: number;
    if (entry.method === 0) {
      size = data.length;
    } else if (entry.method === 8) {
      const remaining = budget - total;
      if (remaining <= 0) return "too-large";
      try {
        size = inflateRawSync(data, { maxOutputLength: remaining }).length;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") return "too-large";
        return null;
      }
    } else {
      return null; // Word only uses stored and deflate; so does JSZip.
    }
    total += size;
    if (total > budget) return "too-large";
  }
  return total;
}
