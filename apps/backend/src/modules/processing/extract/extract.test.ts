import { describe, expect, it } from "vitest";
import { buildDocx, buildJapanesePdf, buildPdf, buildPdfWithBrokenPages, buildZip } from "../../../testing/document-fixtures.ts";
import { PermanentProcessingError, PROCESSING_MESSAGES } from "../errors.ts";
import { extractDocx } from "./docx.ts";
import { extractText } from "./index.ts";
import { extractPdf, pageText } from "./pdf.ts";
import { extractTxt } from "./txt.ts";
import { MAX_EXTRACTED_CHARS } from "./types.ts";
import { inspectZip, MAX_ZIP_ENTRIES, MAX_ZIP_UNCOMPRESSED_BYTES, measureZip } from "./zip-inspect.ts";

async function failure(promise: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof promise === "function" ? promise() : promise);
  } catch (error) {
    expect(error).toBeInstanceOf(PermanentProcessingError);
    return (error as PermanentProcessingError).userMessage;
  }
  throw new Error("expected a PermanentProcessingError");
}

describe("extractPdf", () => {
  it("returns text per page with page numbers and the page count", async () => {
    const pdf = buildPdf([["Alpha line one", "Alpha line two"], ["Beta page"]]);
    const result = await extractPdf(pdf);
    expect(result.pageCount).toBe(2);
    expect(result.pages).toEqual([
      { pageNumber: 1, text: expect.stringMatching(/Alpha line one\s*\n\s*Alpha line two/) },
      { pageNumber: 2, text: expect.stringContaining("Beta page") },
    ]);
  });

  it("separates paragraphs that have a larger gap between them", async () => {
    const result = await extractPdf(buildPdf([["First paragraph.", "", "Second paragraph."]]));
    expect(result.pages[0]!.text).toMatch(/First paragraph\.\s*\n\n\s*Second paragraph\./);
  });

  it("keeps empty pages so page numbers stay right", async () => {
    const result = await extractPdf(buildPdf([[], ["Only text"]]));
    expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(result.pages[0]!.text.trim()).toBe("");
  });

  it("fails a PDF with no text as scanned", async () => {
    expect(await failure(extractPdf(buildPdf([[], []])))).toBe(PROCESSING_MESSAGES.noText);
  });

  it("fails a damaged PDF", async () => {
    expect(await failure(extractPdf(Buffer.from("%PDF-1.4\nthis is not really a pdf")))).toBe(
      PROCESSING_MESSAGES.corruptPdf,
    );
  });

  it("reads text in a non-embedded CJK font through pdf.js's CMaps", async () => {
    const result = await extractPdf(buildJapanesePdf("日本語のテキストです"));
    expect(result.pages).toEqual([{ pageNumber: 1, text: "日本語のテキストです" }]);
  });

  it("skips a page pdf.js can't parse, keeps the others and reports it", async () => {
    const result = await extractPdf(buildPdfWithBrokenPages("Readable page", 1));
    expect(result.pageCount).toBe(2);
    expect(result.pages).toEqual([
      { pageNumber: 1, text: "Readable page" },
      { pageNumber: 2, text: "" },
    ]);
    expect(result.unreadablePages).toEqual([2]);
  });

  it("fails as damaged, not as retryable, when no page can be read", async () => {
    expect(await failure(extractPdf(buildPdfWithBrokenPages(null, 2)))).toBe(PROCESSING_MESSAGES.corruptPdf);
  });

  it("does not modify the caller's buffer", async () => {
    const pdf = buildPdf([["Hello"]]);
    const copy = Buffer.from(pdf);
    await extractPdf(pdf);
    expect(pdf.equals(copy)).toBe(true);
  });
});

describe("pageText", () => {
  const run = (str: string, y: number, hasEOL = true) => ({
    str,
    dir: "ltr",
    transform: [12, 0, 0, 12, 72, y],
    width: 50,
    height: 12,
    fontName: "F1",
    hasEOL,
  });

  it("joins runs on one line and breaks lines on hasEOL", () => {
    expect(pageText([run("Hello ", 700, false), run("world", 700), run("Next", 686)])).toBe("Hello world\nNext");
  });

  it("starts a paragraph after a wide gap or an empty line", () => {
    expect(pageText([run("One", 700), run("Two", 660)])).toBe("One\n\nTwo");
    expect(pageText([run("One", 700), run("", 686), run("Two", 672)])).toBe("One\n\nTwo");
  });

  it("ignores marked-content items", () => {
    expect(pageText([{ type: "beginMarkedContent" }, run("Text", 700)] as never)).toBe("Text");
  });
});

describe("extractDocx", () => {
  it("returns paragraphs separated by blank lines", async () => {
    const result = await extractDocx(buildDocx(["First paragraph.", "Second & last."]));
    expect(result.pageCount).toBeUndefined();
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0]!.pageNumber).toBeUndefined();
    expect(result.pages[0]!.text.trim()).toBe("First paragraph.\n\nSecond & last.");
  });

  it("refuses an archive that declares too much unpacked data, before unpacking it", async () => {
    const bomb = buildDocx(["x"], { declaredDocumentSize: MAX_ZIP_UNCOMPRESSED_BYTES + 1 });
    expect(await failure(extractDocx(bomb))).toBe(PROCESSING_MESSAGES.docxTooLarge);
  });

  it("reads a deflated Word file", async () => {
    const result = await extractDocx(buildDocx(["Compressed paragraph."], { deflate: true }));
    expect(result.pages[0]!.text.trim()).toBe("Compressed paragraph.");
  });

  it("refuses an archive that lies about its size, without unpacking it all", async () => {
    // ~60 MB of padding compresses to ~60 KB and declares only 1 KB.
    const bomb = buildDocx(["x"], { paddingBytes: 60 * 1024 * 1024, deflate: true, declaredDocumentSize: 1024 });
    expect(bomb.length).toBeLessThan(200_000);
    const before = process.memoryUsage().arrayBuffers;
    expect(await failure(extractDocx(bomb))).toBe(PROCESSING_MESSAGES.docxTooLarge);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(MAX_ZIP_UNCOMPRESSED_BYTES + 10 * 1024 * 1024);
  });

  it("fails an entry with corrupt compressed data as damaged", async () => {
    const zip = buildZip([{ name: "word/document.xml", data: "<x/>", deflate: true, rawData: Buffer.from([0xff, 0xff, 0xff]) }]);
    expect(await failure(extractDocx(zip))).toBe(PROCESSING_MESSAGES.corruptDocx);
  });

  it("refuses an archive with too many entries", async () => {
    const entries = Array.from({ length: MAX_ZIP_ENTRIES + 1 }, (_, i) => ({ name: `f${i}`, data: "" }));
    expect(await failure(extractDocx(buildZip(entries)))).toBe(PROCESSING_MESSAGES.docxTooLarge);
  });

  it("fails something that isn't a ZIP, or a ZIP without a Word document", async () => {
    expect(await failure(extractDocx(Buffer.from("PK\x03\x04 garbage word/document.xml", "latin1")))).toBe(
      PROCESSING_MESSAGES.corruptDocx,
    );
    expect(await failure(extractDocx(buildZip([{ name: "word/other.xml", data: "<x/>" }])))).toBe(
      PROCESSING_MESSAGES.corruptDocx,
    );
  });
});

describe("inspectZip", () => {
  it("lists entries and sums declared sizes from the central directory", () => {
    const zip = buildZip([
      { name: "a", data: "hello" },
      { name: "b", data: "", declaredSize: 1000 },
    ]);
    const summary = inspectZip(zip)!;
    expect(summary.declaredBytes).toBe(1005);
    expect(summary.entries.map((e) => [e.name, e.method, e.declaredSize])).toEqual([
      ["a", 0, 5],
      ["b", 0, 1000],
    ]);
  });

  it("returns null without an end-of-directory record or with a truncated directory", () => {
    expect(inspectZip(Buffer.from("not a zip at all, just some bytes"))).toBeNull();
    const zip = buildZip([{ name: "a", data: "hello" }]);
    expect(inspectZip(Buffer.concat([zip.subarray(0, 10), zip.subarray(zip.length - 22)]))).toBeNull();
  });
});

describe("measureZip", () => {
  it("returns the real unpacked size of stored and deflated entries", () => {
    const zip = buildZip([
      { name: "a", data: "hello" },
      { name: "b", data: "x".repeat(10_000), deflate: true, declaredSize: 1 },
    ]);
    expect(measureZip(zip, inspectZip(zip)!, 1_000_000)).toBe(10_005);
  });

  it("stops at the budget across entries", () => {
    const zip = buildZip([
      { name: "a", data: "y".repeat(600), deflate: true },
      { name: "b", data: "z".repeat(600), deflate: true },
    ]);
    expect(measureZip(zip, inspectZip(zip)!, 1_000)).toBe("too-large");
    expect(measureZip(zip, inspectZip(zip)!, 1_200)).toBe(1_200);
  });
});

describe("extractTxt", () => {
  it("decodes UTF-8 and drops a byte-order mark", () => {
    const result = extractTxt(Buffer.from("\uFEFFHéllo\nworld", "utf8"));
    expect(result.pages).toEqual([{ text: "Héllo\nworld" }]);
  });

  it("fails invalid UTF-8", async () => {
    expect(await failure(() => extractTxt(Buffer.from([0x48, 0xff, 0x49])))).toBe(PROCESSING_MESSAGES.invalidText);
  });

  it("fails text over the size cap", async () => {
    expect(await failure(() => extractTxt(Buffer.alloc(MAX_EXTRACTED_CHARS + 1, "a")))).toBe(
      PROCESSING_MESSAGES.textTooLong,
    );
  });
});

describe("extractText", () => {
  it("picks the extractor by kind", async () => {
    expect((await extractText("txt", Buffer.from("plain"))).pages[0]!.text).toBe("plain");
    expect((await extractText("docx", buildDocx(["word"]))).pages[0]!.text.trim()).toBe("word");
    expect((await extractText("pdf", buildPdf([["pdf text"]]))).pages[0]!.text).toContain("pdf text");
  });
});
