import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, sse } from "@/test/fetch-mock.ts";
import { nav } from "@/test/navigation-mock.ts";
import { ChatApp } from "./chat-app.tsx";

const conversation = { id: "c1", title: "", createdAt: "2026-12-18T10:00:00Z", updatedAt: "2026-12-18T10:00:00Z" };
const citation = {
  label: "S1",
  chunkId: "k1",
  documentId: "d1",
  documentTitle: "Harbor report",
  pageStart: 2,
  pageEnd: 2,
  chunkIndex: 0,
  excerpt: "Revenue was 1.4 million euros.",
};

beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = "/chat";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function ask(text: string) {
  await userEvent.type(screen.getByLabelText("Your question"), text);
  await userEvent.keyboard("{Enter}");
}

/** Matches an answer paragraph by its full text (citation labels render as badges, without brackets). */
const answer = (text: string) => (_: string, el: Element | null) => el?.tagName === "P" && el.textContent === text.replace(/\[(S[^\]]*)\]/g, "$1");

describe("ChatApp", () => {
  it("creates a conversation on the first question and streams the answer with citations", async () => {
    // Like Next.js, the pathname follows history.replaceState.
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation((_data, _unused, url) => {
      nav.pathname = String(url);
    });
    const { calls } = mockFetch({
      "GET /api/conversations": () => json({ conversations: [] }),
      "GET /api/documents": () => json({ documents: [{ id: "d1", processingStatus: "COMPLETED" }] }),
      "POST /api/conversations": () => json({ conversation }, 201),
      "POST /api/conversations/c1/messages": async (init) => {
        // Answers after a moment, and honours an abort meanwhile like a real fetch.
        await new Promise((r) => setTimeout(r, 30));
        if (init?.signal?.aborted) throw new DOMException("The user aborted a request.", "AbortError");
        return sse([
          ["message", { userMessageId: "u1", assistantMessageId: "a1" }],
          ["token", { text: "Revenue was " }],
          ["token", { text: "1.4 million euros [S1]." }],
          ["citations", [citation]],
          ["done", {}],
        ]);
      },
    });
    const { rerender } = render(<ChatApp />);
    await ask("What was the revenue?");
    rerender(<ChatApp />);

    expect(await screen.findByText(answer("Revenue was 1.4 million euros [S1]."))).toBeTruthy();
    expect(screen.getByText("What was the revenue?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /S1.*Harbor report.*p\. 2/ })).toBeTruthy();
    expect(screen.queryByText("Document deleted")).toBeNull();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/chat/c1");
    const asked = calls.find((c) => c.url === "/api/conversations/c1/messages")!;
    expect(JSON.parse(String(asked.init!.body))).toEqual({ content: "What was the revenue?" });
  });

  it("keeps a partial answer and shows the error when the stream fails", async () => {
    nav.pathname = "/chat/c1";
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [conversation] }),
      "GET /api/documents": () => json({ documents: [] }),
      "GET /api/conversations/c1": () => json({ conversation, messages: [] }),
      "POST /api/conversations/c1/messages": () =>
        sse([
          ["message", { userMessageId: "u1", assistantMessageId: "a1" }],
          ["token", { text: "Partial" }],
          ["error", { code: "LLM_BUSY", message: "The AI service is busy, try again shortly" }],
        ]),
    });
    render(<ChatApp />);
    await screen.findByText("Ask about your documents");
    await ask("Question?");
    expect(await screen.findByText("Partial")).toBeTruthy();
    expect(screen.getByText(/The AI service is busy, try again shortly/)).toBeTruthy();
    expect(screen.getByText(/The text above is incomplete/)).toBeTruthy();
  });

  it("puts the question back when it is refused by the rate limit", async () => {
    nav.pathname = "/chat/c1";
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [conversation] }),
      "GET /api/documents": () => json({ documents: [] }),
      "GET /api/conversations/c1": () => json({ conversation, messages: [] }),
      "POST /api/conversations/c1/messages": () =>
        json({ error: { code: "RATE_LIMITED", message: "Too many questions." } }, 429, { "retry-after": "30" }),
    });
    render(<ChatApp />);
    await screen.findByText("Ask about your documents");
    await ask("Again?");
    expect((await screen.findByRole("alert")).textContent).toBe("Too many questions. Try again in 30 seconds.");
    expect((screen.getByLabelText("Your question") as HTMLTextAreaElement).value).toBe("Again?");
    expect(screen.queryByText("Again?", { selector: "p" })).toBeNull();
  });

  it("loads an earlier conversation, including failed answers and deleted sources", async () => {
    nav.pathname = "/chat/c1";
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [{ ...conversation, title: "Revenue" }] }),
      "GET /api/documents": () => json({ documents: [] }),
      "GET /api/conversations/c1": () =>
        json({
          conversation,
          messages: [
            { id: "u1", role: "USER", content: "Revenue?", status: "COMPLETED", citations: [], createdAt: "" },
            { id: "a1", role: "ASSISTANT", content: "1.4 million [S1].", status: "COMPLETED", citations: [citation], createdAt: "" },
            { id: "u2", role: "USER", content: "And costs?", status: "COMPLETED", citations: [], createdAt: "" },
            { id: "a2", role: "ASSISTANT", content: "Cos", status: "FAILED", citations: [], createdAt: "" },
          ],
        }),
    });
    render(<ChatApp />);
    expect(await screen.findByText(answer("1.4 million [S1]."))).toBeTruthy();
    expect(screen.getByText("Document deleted")).toBeTruthy();
    expect(screen.getByText(/This answer didn't finish/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Revenue" })).toBeTruthy();
  });

  it("rechecks which documents exist when a conversation is opened", async () => {
    nav.pathname = "/chat/c1";
    let documents = [{ id: "d1", processingStatus: "COMPLETED" }];
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation((_d, _u, url) => {
      nav.pathname = String(url);
    });
    const withCitation = {
      conversation,
      messages: [{ id: "a1", role: "ASSISTANT", content: "Answer [S1].", status: "COMPLETED", citations: [citation], createdAt: "" }],
    };
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [{ ...conversation, title: "One" }, { ...conversation, id: "c2", title: "Two" }] }),
      "GET /api/documents": () => json({ documents }),
      "GET /api/conversations/c1": () => json(withCitation),
      "GET /api/conversations/c2": () => json({ ...withCitation, conversation: { ...conversation, id: "c2" } }),
    });
    const { rerender } = render(<ChatApp />);
    expect(await screen.findByText(answer("Answer [S1]."))).toBeTruthy();
    expect(screen.queryByText("Document deleted")).toBeNull();

    documents = []; // deleted in another tab
    await userEvent.click(screen.getByRole("link", { name: "Two" }));
    expect(pushState).toHaveBeenCalledWith(null, "", "/chat/c2");
    rerender(<ChatApp />);
    expect(await screen.findByText("Document deleted")).toBeTruthy();
  });

  it("offers a conversation picker for small screens", async () => {
    nav.pathname = "/chat";
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [{ ...conversation, title: "Revenue" }] }),
      "GET /api/documents": () => json({ documents: [] }),
    });
    render(<ChatApp />);
    const picker = await screen.findByLabelText("Open a chat");
    await userEvent.selectOptions(picker, "c1");
    expect(pushState).toHaveBeenCalledWith(null, "", "/chat/c1");
  });

  it("says so when the conversation doesn't exist", async () => {
    nav.pathname = "/chat/nope";
    mockFetch({
      "GET /api/conversations": () => json({ conversations: [] }),
      "GET /api/documents": () => json({ documents: [] }),
      "GET /api/conversations/nope": () => json({ error: { code: "NOT_FOUND", message: "Conversation not found" } }, 404),
    });
    render(<ChatApp />);
    expect((await screen.findByRole("alert")).textContent).toContain("doesn't exist");
  });
});
