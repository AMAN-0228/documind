import { describe, expect, it } from "vitest";
import { chunkDocument, estimateTokens, splitSentences } from "./chunker.ts";

/** A sentence of exactly `tokens` estimated tokens (4 chars each), ending with a period. */
const sentence = (tokens: number, tag = "s") => `${tag.padEnd(tokens * 4 - 1, "x")}.`;

describe("estimateTokens", () => {
  it("is characters / 4, rounded up, for Latin text", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });

  it("counts each Chinese, Japanese or Korean character and each digit as a token", () => {
    expect(estimateTokens("日本語")).toBe(3);
    expect(estimateTokens("ひらがなカタカナ")).toBe(8);
    expect(estimateTokens("한국어")).toBe(3);
    expect(estimateTokens("中文")).toBe(2);
    expect(estimateTokens("2026")).toBe(4);
    expect(estimateTokens("Total: 2026")).toBe(4 + 2); // 4 digits + "Total: " (7 chars → 2)
  });

  it("counts a supplementary-plane Han character once", () => {
    expect(estimateTokens("\u{20000}")).toBe(1);
  });
});

describe("splitSentences", () => {
  it("splits after sentence punctuation, keeping closing quotes", () => {
    expect(splitSentences('One. Two! "Three?" Four')).toEqual(["One.", "Two!", '"Three?"', "Four"]);
  });
});

describe("chunkDocument", () => {
  it("returns nothing for empty input", () => {
    expect(chunkDocument([])).toEqual([]);
    expect(chunkDocument([{ text: "" }, { text: "\n\n" }])).toEqual([]);
  });

  it("keeps a short document in one chunk with paragraph breaks", () => {
    const chunks = chunkDocument([{ text: "Para one.\n\nPara two." }]);
    expect(chunks).toEqual([{ index: 0, content: "Para one.\n\nPara two.", pageStart: null, pageEnd: null, tokenCount: 5 }]);
  });

  it("packs paragraphs up to the target size", () => {
    const paragraphs = Array.from({ length: 10 }, (_, i) => sentence(30, `p${i}`));
    const chunks = chunkDocument([{ text: paragraphs.join("\n\n") }], { targetTokens: 100, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(100);
    // No overlap: every paragraph appears exactly once, in order.
    expect(chunks.map((c) => c.content).join("\n\n")).toBe(paragraphs.join("\n\n"));
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
  });

  it("starts each chunk with the previous chunk's last whole sentences, within the overlap", () => {
    const sentences = Array.from({ length: 12 }, (_, i) => sentence(10, `s${i}`));
    const chunks = chunkDocument([{ text: sentences.join("\n\n") }], { targetTokens: 50, overlapTokens: 25 });
    expect(chunks.length).toBeGreaterThan(2);
    for (let i = 1; i < chunks.length; i++) {
      const previous = splitSentences(chunks[i - 1]!.content);
      const current = splitSentences(chunks[i]!.content);
      const shared = previous.filter((s) => current.includes(s));
      expect(shared.length).toBeGreaterThan(0);
      expect(estimateTokens(shared.join(" "))).toBeLessThanOrEqual(25);
      // Shared sentences are the end of the previous chunk and the start of this one.
      expect(previous.slice(-shared.length)).toEqual(shared);
      expect(current.slice(0, shared.length)).toEqual(shared);
      expect(chunks[i]!.tokenCount).toBeLessThanOrEqual(50);
    }
    // Every sentence is covered.
    const all = new Set(chunks.flatMap((c) => splitSentences(c.content)));
    for (const s of sentences) expect(all.has(s)).toBe(true);
  });

  it("splits a long paragraph at sentence ends", () => {
    const paragraph = Array.from({ length: 8 }, (_, i) => sentence(20, `s${i}`)).join(" ");
    const chunks = chunkDocument([{ text: paragraph }], { targetTokens: 50, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(50);
      expect(chunk.content.endsWith(".")).toBe(true);
    }
  });

  it("cuts a sentence longer than the target at a space, or hard as a last resort", () => {
    const words = Array.from({ length: 200 }, () => "word").join(" ");
    const wordChunks = chunkDocument([{ text: words }], { targetTokens: 50, overlapTokens: 0 });
    for (const chunk of wordChunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(50);
      expect(chunk.content).toMatch(/^word( word)*$/);
    }
    const blob = "x".repeat(1000);
    const blobChunks = chunkDocument([{ text: blob }], { targetTokens: 50, overlapTokens: 10 });
    expect(blobChunks.map((c) => c.content).join("")).toBe(blob);
    for (const chunk of blobChunks) expect(chunk.tokenCount).toBeLessThanOrEqual(50);
  });

  it("records page ranges, including chunks that cross a page break", () => {
    const pages = [1, 2, 3].map((pageNumber) => ({ pageNumber, text: `${sentence(20, `a${pageNumber}`)}\n\n${sentence(20, `b${pageNumber}`)}` }));
    const chunks = chunkDocument(pages, { targetTokens: 50, overlapTokens: 0 });
    expect(chunks.map((c) => [c.pageStart, c.pageEnd])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    const crossing = chunkDocument(pages, { targetTokens: 70, overlapTokens: 0 });
    expect(crossing.map((c) => [c.pageStart, c.pageEnd])).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });

  it("skips empty pages without breaking page numbers", () => {
    const chunks = chunkDocument([
      { pageNumber: 1, text: "" },
      { pageNumber: 2, text: "Only page two has text." },
    ]);
    expect(chunks).toEqual([expect.objectContaining({ pageStart: 2, pageEnd: 2 })]);
  });

  it("keeps Chinese and Japanese chunks within the target", () => {
    const japanese = Array.from({ length: 40 }, (_, i) => `これは${i}番目の文です。東京の天気は晴れでした。`).join("");
    const chunks = chunkDocument([{ text: japanese }], { targetTokens: 100, overlapTokens: 20 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(100);
  });

  it("hard-cuts dense text without spaces by token budget, never splitting a surrogate pair", () => {
    const text = "数".repeat(450) + "😀".repeat(10);
    const chunks = chunkDocument([{ text }], { targetTokens: 100, overlapTokens: 0 });
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(100);
      expect(chunk.content).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
    expect(chunks.map((c) => c.content).join("")).toBe(text);
  });

  it("keeps number-heavy tables within the target", () => {
    const table = Array.from({ length: 300 }, (_, i) => `${10_000 + i * 7} ${20_000 + i * 13}`).join(" ");
    const chunks = chunkDocument([{ text: table }]);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(500);
    // ~2,000 characters of digits would be ~2,000 real tokens; chunks must be much smaller.
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThan(700);
  });

  it("refuses an overlap as large as the target", () => {
    expect(() => chunkDocument([{ text: "x" }], { targetTokens: 50, overlapTokens: 50 })).toThrow(/overlap/);
  });

  it("uses about 500 tokens with 75 overlap by default", () => {
    const text = Array.from({ length: 100 }, (_, i) => sentence(25, `s${i}`)).join("\n\n");
    const chunks = chunkDocument([{ text }]);
    for (const chunk of chunks) expect(chunk.tokenCount).toBeLessThanOrEqual(500);
    expect(chunks[0]!.tokenCount).toBeGreaterThan(450);
  });
});
