import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentItem, ProcessingStatus } from "@/lib/types.ts";
import { json, mockFetch } from "@/test/fetch-mock.ts";
import { router } from "@/test/navigation-mock.ts";
import { DocumentsView, POLL_MS } from "./documents-view.tsx";

const doc = (id: string, status: ProcessingStatus, extra: Partial<DocumentItem> = {}): DocumentItem => ({
  id,
  title: `Doc ${id}`,
  originalFileName: `${id}.pdf`,
  mimeType: "application/pdf",
  fileSize: 2048,
  processingStatus: status,
  processingError: null,
  createdAt: "2026-12-18T10:00:00Z",
  ...extra,
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DocumentsView", () => {
  it("polls while a document is processing and stops once it is ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const statuses: ProcessingStatus[] = ["QUEUED", "PROCESSING", "COMPLETED"];
    let i = 0;
    const { calls } = mockFetch({ "GET /api/documents": () => json({ documents: [doc("a", statuses[Math.min(i++, 2)]!)] }) });
    render(<DocumentsView />);
    expect(await screen.findByText("Queued")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(await screen.findByText("Processing")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(await screen.findByText("Ready")).toBeTruthy();
    const after = calls.length;
    await act(() => vi.advanceTimersByTimeAsync(POLL_MS * 3));
    expect(calls.length).toBe(after);
  });

  it("shows why a document failed", async () => {
    mockFetch({ "GET /api/documents": () => json({ documents: [doc("a", "FAILED", { processingError: "No readable text" })] }) });
    render(<DocumentsView />);
    expect(await screen.findByText("No readable text")).toBeTruthy();
  });

  it("uploads a file and tells the user about a duplicate", async () => {
    const { calls } = mockFetch({
      "GET /api/documents": () => json({ documents: [doc("a", "COMPLETED")] }),
      "POST /api/documents": () => json({ document: doc("b", "QUEUED", { originalFileName: "copy.pdf" }), duplicateOf: "a" }, 201),
    });
    render(<DocumentsView />);
    await screen.findByText("Doc a");
    await userEvent.upload(screen.getByLabelText("Choose a file to upload"), new File(["%PDF"], "copy.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("Doc b")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain('same content as "Doc a"');
    const body = calls.find((c) => c.method === "POST")!.init!.body as FormData;
    expect((body.get("file") as File).name).toBe("copy.pdf");
  });

  it("deletes after confirmation and removes the row", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { calls } = mockFetch({
      "GET /api/documents": () => json({ documents: [doc("a", "COMPLETED"), doc("b", "COMPLETED")] }),
      "DELETE /api/documents/a": () => new Response(null, { status: 202 }),
    });
    render(<DocumentsView />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete Doc a" }));
    expect(screen.queryByText("Doc a")).toBeNull();
    expect(screen.getByText("Doc b")).toBeTruthy();
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("does nothing when the delete is not confirmed", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { calls } = mockFetch({ "GET /api/documents": () => json({ documents: [doc("a", "COMPLETED")] }) });
    render(<DocumentsView />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete Doc a" }));
    expect(within(screen.getByRole("table")).getByText("Doc a")).toBeTruthy();
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("sends the user to log in when the session has ended", async () => {
    mockFetch({ "GET /api/documents": () => json({ error: { code: "UNAUTHENTICATED", message: "Log in" } }, 401) });
    render(<DocumentsView />);
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
  });
});
