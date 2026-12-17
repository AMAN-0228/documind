import type { FileKind } from "../../documents/file-validation.ts";
import { extractDocx } from "./docx.ts";
import { extractPdf } from "./pdf.ts";
import { extractTxt } from "./txt.ts";
import type { ExtractedDocument } from "./types.ts";

export type { ExtractedDocument, ExtractedPage } from "./types.ts";

export type Extractor = (kind: FileKind, bytes: Buffer) => Promise<ExtractedDocument>;

export const extractText: Extractor = async (kind, bytes) => {
  switch (kind) {
    case "pdf":
      return extractPdf(bytes);
    case "docx":
      return extractDocx(bytes);
    case "txt":
      return extractTxt(bytes);
  }
};
