import { describe, expect, it } from "vitest";
import { conversationTitle, fileKind, formatFileSize, formatPages, isInProgress } from "./format.ts";

describe("format", () => {
  it("formats sizes", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("names file kinds", () => {
    expect(fileKind("application/pdf")).toBe("PDF");
    expect(fileKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("DOCX");
    expect(fileKind("text/plain")).toBe("TXT");
  });

  it("formats page ranges", () => {
    expect(formatPages({ pageStart: null, pageEnd: null })).toBe("");
    expect(formatPages({ pageStart: 3, pageEnd: 3 })).toBe("p. 3");
    expect(formatPages({ pageStart: 3, pageEnd: 5 })).toBe("pp. 3–5");
  });

  it("knows which statuses are still moving", () => {
    expect(isInProgress("QUEUED")).toBe(true);
    expect(isInProgress("PROCESSING")).toBe(true);
    expect(isInProgress("COMPLETED")).toBe(false);
    expect(isInProgress("FAILED")).toBe(false);
  });

  it("shows a placeholder for untitled conversations", () => {
    expect(conversationTitle("")).toBe("New chat");
    expect(conversationTitle("Revenue")).toBe("Revenue");
  });
});
