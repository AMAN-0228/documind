import { describe, expect, it } from "vitest";
import { chunk } from "../../testing/chat-fakes.ts";
import { buildCitations, EXCERPT_CHARS, extractLabels } from "./citations.ts";
import { labelSources } from "./prompt.ts";

describe("extractLabels", () => {
  it("finds labels in the forms models write them, in order of first use, once each", () => {
    expect(extractLabels("A [S2]. B [S1, S3]. C [S1][s4]. D [ S5 ]. E [S2; S6]")).toEqual(["S2", "S1", "S3", "S4", "S5", "S6"]);
  });

  it("expands ranges and drops leading zeros", () => {
    expect(extractLabels("A [S1-S3]. B [S5\u20136]. C [S01, S002]. D [s4 \u2014 s4]")).toEqual(["S1", "S2", "S3", "S5", "S6", "S4"]);
  });

  it("doesn't expand a backwards or huge range", () => {
    expect(extractLabels("[S3-S1] [S1-S999]")).toEqual(["S3", "S1", "S999"]);
  });

  it("ignores things that aren't labels", () => {
    expect(extractLabels("See [1], [Source 2], S3, [S], (S4) and [S1 and S2]")).toEqual([]);
  });
});

describe("buildCitations", () => {
  const first = chunk({ content: "Revenue grew 12% in 2025.", pageStart: 3, pageEnd: 4, chunkIndex: 7 });
  const second = chunk({ content: "x".repeat(500), documentTitle: "Long", pageStart: null, pageEnd: null });
  const sources = labelSources([first, second]);

  it("maps used labels to snapshots of the chunks they were given for", () => {
    expect(buildCitations("Growth was 12% [S1].", sources)).toEqual([
      {
        label: "S1",
        chunkId: first.chunkId,
        documentId: first.documentId,
        documentTitle: "Annual report 2025",
        pageStart: 3,
        pageEnd: 4,
        chunkIndex: 7,
        excerpt: "Revenue grew 12% in 2025.",
      },
    ]);
  });

  it("drops labels that weren't provided", () => {
    const citations = buildCitations("Made up [S7]. Real [S2]. Also made up [S0].", sources);
    expect(citations.map((c) => c.label)).toEqual(["S2"]);
  });

  it("stores only a short excerpt, never the full chunk", () => {
    const [citation] = buildCitations("[S2]", sources);
    expect(citation!.excerpt).toHaveLength(EXCERPT_CHARS + 1);
    expect(citation!.excerpt.endsWith("…")).toBe(true);
  });

  it("returns nothing for an answer without labels", () => {
    expect(buildCitations("I couldn't find that in the documents.", sources)).toEqual([]);
  });
});
