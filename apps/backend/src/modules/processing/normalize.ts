/**
 * Cleans extracted text before chunking:
 * - unifies line endings;
 * - removes NUL and other control characters, zero-width characters and soft hyphens;
 * - turns tabs and unusual spaces into plain spaces and collapses runs of them;
 * - trims spaces around line breaks;
 * - keeps paragraph breaks (a blank line) but collapses longer runs of blank lines.
 * Lone UTF-16 surrogates are replaced, so the text is always valid for Postgres.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\t\v\f\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, " ")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/ {2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
