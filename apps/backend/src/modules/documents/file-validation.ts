import { AppError } from "../../lib/errors.ts";

export type FileKind = "pdf" | "docx" | "txt";

const CANONICAL_MIME: Record<FileKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

/** The file kind for a stored document's MIME type (always canonical, see validateUpload), or null. */
export function kindForMimeType(mimeType: string): FileKind | null {
  const entry = Object.entries(CANONICAL_MIME).find(([, mime]) => mime === mimeType);
  return entry ? (entry[0] as FileKind) : null;
}

const MAX_NAME_LENGTH = 255;

export interface ValidatedFile {
  kind: FileKind;
  /** The canonical MIME type for the kind, not the client-supplied one. */
  mimeType: string;
  /** Cleaned file name, safe to store and display. Never used to build a storage path. */
  fileName: string;
  /** File name without its extension. */
  title: string;
}

const unsupported = (message: string) => new AppError(400, "UNSUPPORTED_FILE", message);

/**
 * Keeps only the last path segment, drops control characters and caps the length
 * (keeping the extension), so the name is safe to store and show back.
 */
export function sanitizeFileName(raw: string): string {
  // Control characters are U+0000–U+001F and U+007F.
  const base = (raw.split(/[/\\]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (base.length <= MAX_NAME_LENGTH) return base;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && base.length - dot <= 10 ? base.slice(dot) : "";
  return base.slice(0, MAX_NAME_LENGTH - ext.length) + ext;
}

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
}

function isKind(ext: string): ext is FileKind {
  return ext === "pdf" || ext === "docx" || ext === "txt";
}

/** "text/plain; charset=utf-8" → "text/plain" */
function baseMime(mime: string): string {
  return (mime.split(";")[0] ?? "").trim().toLowerCase();
}

function startsWith(bytes: Buffer, signature: string): boolean {
  return bytes.subarray(0, signature.length).equals(Buffer.from(signature, "latin1"));
}

function hasValidSignature(kind: FileKind, bytes: Buffer): boolean {
  switch (kind) {
    case "pdf":
      return startsWith(bytes, "%PDF-");
    case "docx":
      // Every ZIP (xlsx, zip, jar…) starts with PK\x03\x04; a Word file also lists word/document.xml.
      // A byte search of the ZIP's file names is enough here; the worker parses it properly (Step 4).
      return startsWith(bytes, "PK\x03\x04") && bytes.includes("word/document.xml", 0, "latin1");
    case "txt":
      if (bytes.includes(0)) return false;
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return true;
      } catch {
        return false;
      }
  }
}

/**
 * Extension, MIME type and content signature must all agree. Throws 400 UNSUPPORTED_FILE.
 * The file is untrusted: the checks look only at bytes and never execute or parse beyond that.
 */
export function validateUpload(input: { originalName: string; mimeType: string; bytes: Buffer }): ValidatedFile {
  const fileName = sanitizeFileName(input.originalName);
  const ext = extensionOf(fileName);
  if (!isKind(ext)) throw unsupported("Only PDF, DOCX and TXT files are supported");
  if (input.bytes.length === 0) throw unsupported("The file is empty");
  if (baseMime(input.mimeType) !== CANONICAL_MIME[ext]) {
    throw unsupported(`The file type doesn't match its .${ext} extension`);
  }
  if (!hasValidSignature(ext, input.bytes)) {
    throw unsupported(ext === "txt" ? "Text files must be UTF-8 encoded" : `The file content is not a valid .${ext} file`);
  }
  const title = fileName.slice(0, fileName.length - ext.length - 1).trim() || "Untitled";
  return { kind: ext, mimeType: CANONICAL_MIME[ext], fileName, title };
}
