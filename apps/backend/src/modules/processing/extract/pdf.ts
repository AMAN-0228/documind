import { createRequire } from "node:module";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { type ExtractedDocument, type ExtractedPage, MAX_EXTRACTED_CHARS } from "./types.ts";

export const MAX_PDF_PAGES = 1_000;

/** A gap between lines larger than this many line heights starts a new paragraph. */
const PARAGRAPH_GAP = 1.8;

// pdf.js's own data files. CMaps are needed to read text in fonts that aren't embedded and use a
// predefined CMap (common in Chinese, Japanese and Korean PDFs); without them such pages come out
// empty. In Node these are file paths (with a trailing slash), read by pdf.js from disk.
const PDFJS_DIR = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const CMAP_DIR = `${PDFJS_DIR}/cmaps/`;
const STANDARD_FONT_DIR = `${PDFJS_DIR}/standard_fonts/`;

/**
 * Text per page with pdf.js. Only text is read: no font rendering, images, scripts, forms or network
 * fetches; only pdf.js's bundled CMaps and standard fonts are read from disk.
 * - A page that pdf.js can't parse is kept as an empty page (page numbers stay right) and listed in
 *   `unreadablePages`. pdf.js works in memory, so such errors are deterministic: never retried.
 * - No readable page at all → damaged PDF. Readable pages but no text (usually a scan) → no text.
 */
export async function extractPdf(bytes: Buffer): Promise<ExtractedDocument> {
  const task = getDocument({
    data: new Uint8Array(bytes), // a copy: pdf.js takes ownership of the array
    cMapUrl: CMAP_DIR,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONT_DIR,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: false,
    verbosity: 0,
  });

  try {
    let pdf;
    try {
      pdf = await task.promise;
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      const message = name === "PasswordException" ? PROCESSING_MESSAGES.encryptedPdf : PROCESSING_MESSAGES.corruptPdf;
      throw new PermanentProcessingError(message, { cause: error });
    }
    if (pdf.numPages > MAX_PDF_PAGES) throw new PermanentProcessingError(PROCESSING_MESSAGES.tooManyPages);

    const pages: ExtractedPage[] = [];
    const unreadablePages: number[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const text = await readPage(pdf, pageNumber);
      if (text === null) {
        unreadablePages.push(pageNumber);
        pages.push({ pageNumber, text: "" });
        continue;
      }
      totalChars += text.length;
      if (totalChars > MAX_EXTRACTED_CHARS) throw new PermanentProcessingError(PROCESSING_MESSAGES.textTooLong);
      pages.push({ pageNumber, text });
    }

    if (unreadablePages.length === pdf.numPages) throw new PermanentProcessingError(PROCESSING_MESSAGES.corruptPdf);
    if (pages.every((page) => page.text.trim() === "")) {
      throw new PermanentProcessingError(PROCESSING_MESSAGES.noText);
    }
    return { pages, pageCount: pdf.numPages, ...(unreadablePages.length > 0 ? { unreadablePages } : {}) };
  } finally {
    await task.destroy();
  }
}

type PdfDocument = Awaited<ReturnType<typeof getDocument>["promise"]>;

/** A page's text, or null if pdf.js can't parse the page. */
async function readPage(pdf: PdfDocument, pageNumber: number): Promise<string | null> {
  let page;
  try {
    page = await pdf.getPage(pageNumber);
    return pageText((await page.getTextContent()).items);
  } catch {
    return null;
  } finally {
    page?.cleanup();
  }
}

interface Line {
  text: string;
  /** Baseline y (PDF units, growing upwards) and height of the line's first text run. */
  y: number | null;
  height: number;
}

/** Joins a page's text runs into lines, and lines into paragraphs separated by a blank line. */
export function pageText(items: Array<TextItem | TextMarkedContent>): string {
  const lines: Line[] = [];
  let current: Line = { text: "", y: null, height: 0 };
  for (const item of items) {
    if (!("str" in item)) continue;
    if (current.y === null && item.str.trim() !== "") {
      current.y = item.transform[5] ?? null;
      current.height = item.height;
    }
    current.text += item.str;
    if (item.hasEOL) {
      lines.push(current);
      current = { text: "", y: null, height: 0 };
    }
  }
  if (current.text !== "") lines.push(current);

  let out = "";
  let previous: Line | null = null;
  for (const line of lines) {
    if (line.text.trim() === "") {
      // An empty line is an explicit paragraph break.
      if (out !== "") out += "\n\n";
      previous = null;
      continue;
    }
    if (previous && out !== "" && !out.endsWith("\n\n")) {
      const gap = previous.y !== null && line.y !== null ? Math.abs(previous.y - line.y) : 0;
      const height = Math.max(previous.height, line.height);
      out += height > 0 && gap > PARAGRAPH_GAP * height ? "\n\n" : "\n";
    }
    out += line.text;
    previous = line;
  }
  return out;
}
