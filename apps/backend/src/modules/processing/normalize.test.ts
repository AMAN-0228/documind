import { describe, expect, it } from "vitest";
import { normalizeText } from "./normalize.ts";

describe("normalizeText", () => {
  it("unifies line endings", () => {
    expect(normalizeText("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("removes NUL, control and invisible characters", () => {
    expect(normalizeText("a\u0000b\u0007c\u001Fd\u007Fe\u200Bf\uFEFFg\u00ADh")).toBe("abcdefgh");
  });

  it("collapses tabs and unusual spaces into one space", () => {
    expect(normalizeText("a \t\u00A0 b\u2003c")).toBe("a b c");
  });

  it("trims spaces around line breaks and keeps paragraph breaks", () => {
    expect(normalizeText("  one  \n  two \n\n\n\n three ")).toBe("one\ntwo\n\nthree");
  });

  it("replaces lone surrogates so Postgres accepts the text", () => {
    expect(normalizeText("a\uD800b")).toBe("a\uFFFDb");
    expect(normalizeText("emoji 😀 stays")).toBe("emoji 😀 stays");
  });

  it("returns an empty string for whitespace-only input", () => {
    expect(normalizeText(" \n\n\t ")).toBe("");
  });
});
