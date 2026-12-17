import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem, TextMarkedContent } from "pdfjs-dist/types/src/display/api.js";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { type ExtractedDocument, type ExtractedPage, MAX_EXTRACTED_CHARS } from "./types.ts";

export const MAX_PDF_PAGES = 1_000;

/** A gap between lines larger than this many line heights starts a new paragraph. */
const PARAGRAPH_GAP = 1.8;

/**
 * Text per page with pdf.js. Only text is read: no fonts, images, scripts, forms or network fetches.
 * A PDF with no text at all (usually a scan) is a permanent failure.
 */
export async function extractPdf(bytes: Buffer): Promise<ExtractedDocument> {
  const task = getDocument({
    data: new Uint8Array(bytes), // a copy: pdf.js takes ownership of the array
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
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const text = pageText(content.items);
        totalChars += text.length;
        if (totalChars > MAX_EXTRACTED_CHARS) throw new PermanentProcessingError(PROCESSING_MESSAGES.textTooLong);
        pages.push({ pageNumber, text });
      } finally {
        page.cleanup();
      }
    }

    if (pages.every((page) => page.text.trim() === "")) {
      throw new PermanentProcessingError(PROCESSING_MESSAGES.noText);
    }
    return { pages, pageCount: pdf.numPages };
  } finally {
    await task.destroy();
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
