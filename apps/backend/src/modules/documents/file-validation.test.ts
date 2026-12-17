import { describe, expect, it } from "vitest";
import { AppError } from "../../lib/errors.ts";
import { sanitizeFileName, validateUpload } from "./file-validation.ts";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
/** Not a real DOCX, but has the two things the check looks at: a ZIP header and the Word part name. */
const docxBytes = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), Buffer.from("....word/document.xml....")]);
const xlsxBytes = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), Buffer.from("....xl/workbook.xml....")]);

function rejection(fn: () => unknown): AppError {
  try {
    fn();
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error("expected a rejection");
}

describe("validateUpload accepts", () => {
  it("a PDF", () => {
    expect(validateUpload({ originalName: "Annual Report.pdf", mimeType: PDF, bytes: pdfBytes })).toEqual({
      kind: "pdf",
      mimeType: PDF,
      fileName: "Annual Report.pdf",
      title: "Annual Report",
    });
  });

  it("a DOCX", () => {
    expect(validateUpload({ originalName: "notes.DOCX", mimeType: DOCX, bytes: docxBytes }).kind).toBe("docx");
  });

  it("UTF-8 text with a BOM and a charset parameter on the MIME type", () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("héllo wörld ✓")]);
    const result = validateUpload({ originalName: "readme.txt", mimeType: "text/plain; charset=utf-8", bytes });
    expect(result.mimeType).toBe("text/plain");
  });
});

describe("validateUpload rejects with 400 UNSUPPORTED_FILE", () => {
  it.each([
    ["an unsupported extension", { originalName: "tool.exe", mimeType: "application/octet-stream", bytes: pdfBytes }],
    ["a file without an extension", { originalName: "README", mimeType: "text/plain", bytes: Buffer.from("hi") }],
    ["a renamed executable", { originalName: "invoice.pdf", mimeType: PDF, bytes: Buffer.from("MZ\x90\x00", "latin1") }],
    ["a MIME type that doesn't match the extension", { originalName: "a.pdf", mimeType: "text/plain", bytes: pdfBytes }],
    ["a ZIP that isn't a Word file", { originalName: "sheet.docx", mimeType: DOCX, bytes: xlsxBytes }],
    ["invalid UTF-8 text", { originalName: "a.txt", mimeType: "text/plain", bytes: Buffer.from([0x68, 0xc3, 0x28]) }],
    ["text containing a NUL byte", { originalName: "a.txt", mimeType: "text/plain", bytes: Buffer.from("a\0b") }],
    ["an empty file", { originalName: "a.txt", mimeType: "text/plain", bytes: Buffer.alloc(0) }],
  ])("%s", (_label, input) => {
    const err = rejection(() => validateUpload(input));
    expect(err.status).toBe(400);
    expect(err.code).toBe("UNSUPPORTED_FILE");
  });
});

describe("sanitizeFileName", () => {
  it("keeps only the last path segment", () => {
    expect(sanitizeFileName("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(sanitizeFileName("C:\\Users\\a\\report.pdf")).toBe("report.pdf");
  });

  it("removes control characters", () => {
    expect(sanitizeFileName("re\u0000po\nrt.pdf")).toBe("report.pdf");
  });

  it("caps long names at 255 characters, keeping the extension", () => {
    const name = sanitizeFileName(`${"a".repeat(400)}.pdf`);
    expect(name).toHaveLength(255);
    expect(name.endsWith(".pdf")).toBe(true);
  });

  it("keeps non-ASCII names", () => {
    expect(sanitizeFileName("Résumé – 履歴書.pdf")).toBe("Résumé – 履歴書.pdf");
  });

  it("falls back to Untitled when only the extension is left", () => {
    expect(validateUpload({ originalName: ".pdf", mimeType: PDF, bytes: pdfBytes }).title).toBe("Untitled");
  });
});
