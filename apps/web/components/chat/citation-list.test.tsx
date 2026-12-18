import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Citation } from "@/lib/types.ts";
import { CitationList } from "./citation-list.tsx";

const citation = (label: string, documentId: string, pages: [number | null, number | null] = [3, 4]): Citation => ({
  label,
  chunkId: `chunk-${label}`,
  documentId,
  documentTitle: `Report ${label}`,
  pageStart: pages[0],
  pageEnd: pages[1],
  chunkIndex: 0,
  excerpt: `Excerpt of ${label}`,
});

describe("CitationList", () => {
  it("shows label, document and pages, and opens the excerpt", async () => {
    render(<CitationList citations={[citation("S1", "d1")]} existingDocumentIds={new Set(["d1"])} />);
    const chip = screen.getByRole("button", { name: /S1.*Report S1.*pp\. 3–4/ });
    expect(screen.queryByText("Excerpt of S1")).toBeNull();
    await userEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Excerpt of S1")).toBeTruthy();
  });

  it("marks sources whose document was deleted, but still shows their excerpt", async () => {
    render(<CitationList citations={[citation("S1", "gone"), citation("S2", "d2", [null, null])]} existingDocumentIds={new Set(["d2"])} />);
    expect(screen.getAllByText("Document deleted")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /S1/ }).textContent).toContain("Document deleted");
    expect(screen.getByRole("button", { name: /S2/ }).textContent).not.toContain("p.");
    await userEvent.click(screen.getByRole("button", { name: /S1/ }));
    expect(screen.getByText("Excerpt of S1")).toBeTruthy();
  });

  it("marks nothing deleted while the document list is still loading", () => {
    render(<CitationList citations={[citation("S1", "d1")]} existingDocumentIds={null} />);
    expect(screen.queryByText("Document deleted")).toBeNull();
  });
});
