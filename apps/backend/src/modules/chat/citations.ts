import type { PromptSource } from "./prompt.ts";

/** Stored in messages.citations (data-model.md). A snapshot, not a foreign key: it survives document deletion (D-21). */
export interface CitationSnapshot {
  label: string;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageStart: number | null;
  pageEnd: number | null;
  chunkIndex: number;
  /** The start of the chunk, never its full text. */
  excerpt: string;
}

export const EXCERPT_CHARS = 200;

/** One label or a range: `S1`, `S01`, `S1-S3`, `S1–3` (hyphen, en or em dash). */
const LABEL = String.raw`S\d+(?:\s*[-\u2013\u2014]\s*S?\d+)?`;
/** `[S1]`, `[S1, S3]`, `[S1; S2]`, `[S1][S2]`, `[ s2 ]`, `[S1-S3]`. */
const LABEL_GROUP = new RegExp(String.raw`\[\s*(${LABEL}(?:\s*[,;]\s*${LABEL})*)\s*\]`, "gi");
/** A range is expanded only up to this many labels; prompts never have more sources than this. */
const MAX_RANGE = 20;

/** The source labels used in an answer, as `S<n>` without leading zeros, in order of first use, without duplicates. */
export function extractLabels(answer: string): string[] {
  const labels: string[] = [];
  const add = (n: number) => {
    const label = `S${n}`;
    if (!labels.includes(label)) labels.push(label);
  };
  for (const match of answer.matchAll(LABEL_GROUP)) {
    for (const part of match[1]!.split(/[,;]/)) {
      const [from, to] = (part.match(/\d+/g) ?? []).map(Number);
      if (from === undefined) continue;
      if (to === undefined || to < from || to - from >= MAX_RANGE) {
        add(from);
        if (to !== undefined && to !== from) add(to);
      } else {
        for (let n = from; n <= to; n++) add(n);
      }
    }
  }
  return labels;
}

/**
 * Citation snapshots for the labels the answer used. Labels that weren't provided (invented by the
 * model, or copied from a document) are dropped: a citation always points at a chunk the model was given.
 */
export function buildCitations(answer: string, sources: PromptSource[]): CitationSnapshot[] {
  const byLabel = new Map(sources.map((source) => [source.label, source]));
  const citations: CitationSnapshot[] = [];
  for (const label of extractLabels(answer)) {
    const source = byLabel.get(label);
    if (!source) continue;
    const { chunk } = source;
    citations.push({
      label,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentTitle: chunk.documentTitle,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      chunkIndex: chunk.chunkIndex,
      excerpt: excerpt(chunk.content),
    });
  }
  return citations;
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  return chars.length <= EXCERPT_CHARS ? flat : `${chars.slice(0, EXCERPT_CHARS).join("").trimEnd()}…`;
}
