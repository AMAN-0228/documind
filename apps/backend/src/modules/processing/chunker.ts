/**
 * Splits a document into overlapping chunks for embedding (Q2 → D-37, token estimate D-38).
 *
 * - Paragraphs (separated by a blank line) are packed into chunks of up to `targetTokens`.
 * - A paragraph longer than that is split at sentence ends; a sentence longer than that is split
 *   at a line break or space near the limit (a hard cut only if there is none).
 * - Each chunk after the first starts with the last whole sentences of the previous chunk, up to
 *   `overlapTokens`, so a fact spanning a boundary is retrievable from either side.
 * - Chunks may cross PDF page breaks; `pageStart`/`pageEnd` record the range.
 *
 * Pure: no I/O, deterministic.
 */

export interface ChunkerPage {
  pageNumber?: number;
  /** Normalized text (see normalize.ts). */
  text: string;
}

export interface Chunk {
  index: number;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
}

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
}

export const DEFAULT_TARGET_TOKENS = 500;
export const DEFAULT_OVERLAP_TOKENS = 75;

/** Approximate token count: characters / 4 (D-38). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** A piece of text that is never split further: a paragraph, or part of a long one. */
interface Unit {
  text: string;
  page: number | null;
  /** How this unit joins the text before it: a paragraph break, or a space within a paragraph. */
  joiner: "\n\n" | " ";
}

export function chunkDocument(pages: ChunkerPage[], options: ChunkOptions = {}): Chunk[] {
  const target = options.targetTokens ?? DEFAULT_TARGET_TOKENS;
  const overlap = options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS;
  if (overlap >= target) throw new Error("overlapTokens must be smaller than targetTokens");

  const units = toUnits(pages, target);
  const chunks: Chunk[] = [];
  let current: Unit[] = [];
  let hasNewContent = false;

  const emit = () => {
    if (!hasNewContent) return;
    chunks.push(toChunk(chunks.length, current));
    current = overlapUnits(current, overlap);
    hasNewContent = false;
  };

  for (const unit of units) {
    if (hasNewContent && estimateTokens(join([...current, unit])) > target) emit();
    // Drop overlap from the front until the new unit fits (a unit alone always fits).
    while (current.length > 0 && estimateTokens(join([...current, unit])) > target) current.shift();
    current.push(unit);
    hasNewContent = true;
  }
  emit();
  return chunks;
}

function toUnits(pages: ChunkerPage[], target: number): Unit[] {
  const units: Unit[] = [];
  for (const page of pages) {
    const pageNumber = page.pageNumber ?? null;
    for (const paragraph of page.text.split(/\n{2,}/)) {
      const text = paragraph.trim();
      if (text === "") continue;
      splitParagraph(text, target).forEach((piece, i) =>
        units.push({ text: piece, page: pageNumber, joiner: i === 0 ? "\n\n" : " " }),
      );
    }
  }
  return units;
}

/** A paragraph as pieces of at most `target` tokens, packed from whole sentences where possible. */
function splitParagraph(paragraph: string, target: number): string[] {
  if (estimateTokens(paragraph) <= target) return [paragraph];
  const pieces: string[] = [];
  let piece = "";
  for (const sentence of splitSentences(paragraph).flatMap((s) => hardSplit(s, target))) {
    const candidate = piece === "" ? sentence : `${piece} ${sentence}`;
    if (piece !== "" && estimateTokens(candidate) > target) {
      pieces.push(piece);
      piece = sentence;
    } else {
      piece = candidate;
    }
  }
  if (piece !== "") pieces.push(piece);
  return pieces;
}

/** Splits after ., ! or ? (and closing quotes or brackets) followed by whitespace. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…。！？]["'”’)\]]*)\s+/u)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** Cuts text longer than `target` tokens at a line break or space near the limit. */
function hardSplit(text: string, target: number): string[] {
  const maxChars = target * 4;
  const parts: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf("\n", maxChars);
    if (cut < maxChars / 2) cut = rest.lastIndexOf(" ", maxChars);
    if (cut < maxChars / 2) {
      cut = maxChars;
      // Don't cut a surrogate pair in half.
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    }
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== "") parts.push(rest);
  return parts.filter((p) => p !== "");
}

/**
 * The trailing whole sentences of a chunk, up to `overlap` tokens, as units for the next chunk.
 * Never the whole chunk, so every chunk adds something new.
 */
function overlapUnits(chunk: Unit[], overlap: number): Unit[] {
  if (overlap <= 0) return [];
  const sentences: Unit[] = chunk.flatMap((unit) =>
    splitSentences(unit.text).map((text, i) => ({ text, page: unit.page, joiner: i === 0 ? unit.joiner : " " })),
  );
  const tail: Unit[] = [];
  for (let i = sentences.length - 1; i > 0; i--) {
    const candidate = [sentences[i]!, ...tail];
    if (estimateTokens(join(candidate)) > overlap) break;
    tail.unshift(sentences[i]!);
  }
  return tail;
}

function join(units: Unit[]): string {
  return units.map((unit, i) => (i === 0 ? unit.text : unit.joiner + unit.text)).join("");
}

function toChunk(index: number, units: Unit[]): Chunk {
  const content = join(units);
  const pages = units.map((u) => u.page).filter((p): p is number => p !== null);
  return {
    index,
    content,
    pageStart: pages.length > 0 ? Math.min(...pages) : null,
    pageEnd: pages.length > 0 ? Math.max(...pages) : null,
    tokenCount: estimateTokens(content),
  };
}
