"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isUnauthenticated } from "@/lib/api.ts";
import { askQuestion } from "@/lib/chat-stream.ts";
import { conversationTitle } from "@/lib/format.ts";
import type { Conversation, DocumentItem, Message } from "@/lib/types.ts";
import { Alert, Button, cx, Spinner } from "../ui.tsx";
import { Composer } from "./composer.tsx";
import { MessageItem, type UiMessage } from "./message-item.tsx";

/** `/chat/{id}` → id; `/chat` → null. */
function idFromPath(pathname: string): string | null {
  const match = /^\/chat\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]!) : null;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return error.retryAfter ? `${error.message} Try again in ${error.retryAfter} seconds.` : error.message;
    }
    return error.message;
  }
  return "Could not reach the server. Check your connection and try again.";
}

/**
 * Conversation list + thread. One client component for `/chat` and `/chat/{id}`: switching
 * conversations updates the URL with history.pushState (Next.js keeps usePathname in sync), so a
 * streaming answer isn't torn down by a page navigation.
 */
export function ChatApp() {
  const router = useRouter();
  const pathname = usePathname();
  const activeId = idFromPath(pathname);

  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [threadState, setThreadState] = useState<"idle" | "loading" | "missing">("idle");
  const [documentIds, setDocumentIds] = useState<ReadonlySet<string> | null>(null);
  const [readyCount, setReadyCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);

  const stream = useRef<AbortController | null>(null);
  /** A conversation this page just created: its (empty) history needn't be loaded. */
  const created = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const fail = useCallback(
    (err: unknown) => {
      if (isUnauthenticated(err)) router.replace("/login");
      else setError(errorText(err));
    },
    [router],
  );

  const loadConversations = useCallback(async () => {
    try {
      const { conversations } = await api<{ conversations: Conversation[] }>("/conversations");
      setConversations(conversations);
    } catch (err) {
      fail(err);
    }
  }, [fail]);

  /** Which documents still exist (for "Document deleted" chips) and how many are ready. */
  const loadDocuments = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: DocumentItem[] }>("/documents");
      setDocumentIds(new Set(documents.map((d) => d.id)));
      setReadyCount(documents.filter((d) => d.processingStatus === "COMPLETED").length);
    } catch (err) {
      fail(err);
    }
  }, [fail]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  // Load the thread whenever the URL's conversation changes.
  useEffect(() => {
    // The URL changed because the first question just created this conversation: its answer is
    // streaming right now, so neither abort it nor reload the (still empty) history.
    if (activeId !== null && created.current === activeId) {
      created.current = null;
      return;
    }
    stream.current?.abort();
    setError(null);
    if (!activeId) {
      setMessages([]);
      setThreadState("idle");
      void loadDocuments();
      return;
    }
    let cancelled = false;
    setThreadState("loading");
    setMessages([]);
    // Refreshed per conversation, so a document deleted meanwhile (e.g. in another tab) shows as deleted.
    void loadDocuments();
    api<{ conversation: Conversation; messages: Message[] }>(`/conversations/${encodeURIComponent(activeId)}`)
      .then(({ messages }) => {
        if (cancelled) return;
        setMessages(messages);
        setThreadState("idle");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) setThreadState("missing");
        else {
          setThreadState("idle");
          fail(err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, fail, loadDocuments]);

  useEffect(() => () => stream.current?.abort(), []);

  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: "end" });
  }, [messages]);

  function open(id: string | null) {
    if (id === activeId) return;
    window.history.pushState(null, "", id ? `/chat/${id}` : "/chat");
  }

  async function removeConversation(conversation: Conversation) {
    if (!window.confirm(`Delete the chat "${conversationTitle(conversation.title)}"? Its messages are removed for good.`)) return;
    try {
      await api(`/conversations/${conversation.id}`, { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) {
        fail(err);
        return;
      }
    }
    setConversations((list) => (list ?? []).filter((c) => c.id !== conversation.id));
    if (conversation.id === activeId) open(null);
  }

  const patchAnswer = (id: string, patch: (m: UiMessage) => UiMessage) =>
    setMessages((list) => list.map((m) => (m.id === id ? patch(m) : m)));

  /** Returns false if the question wasn't accepted, so the composer keeps the text. */
  async function send(text: string): Promise<boolean> {
    setError(null);
    let conversationId = activeId;
    if (!conversationId) {
      try {
        const { conversation } = await api<{ conversation: Conversation }>("/conversations", { method: "POST", json: {} });
        conversationId = conversation.id;
        created.current = conversation.id;
        setConversations((list) => [conversation, ...(list ?? [])]);
        window.history.replaceState(null, "", `/chat/${conversation.id}`);
      } catch (err) {
        fail(err);
        return false;
      }
    }

    const now = new Date().toISOString();
    let userId = `local-user-${now}`;
    let answerId = `local-answer-${now}`;
    setMessages((list) => [
      ...list,
      { id: userId, role: "USER", content: text, status: "COMPLETED", citations: [], createdAt: now },
      { id: answerId, role: "ASSISTANT", content: "", status: "COMPLETED", citations: [], createdAt: now, streaming: true },
    ]);

    const controller = new AbortController();
    stream.current = controller;
    setStreaming(true);
    try {
      await askQuestion(
        conversationId,
        text,
        {
          onMessage: ({ userMessageId, assistantMessageId }) => {
            const [oldUser, oldAnswer] = [userId, answerId];
            setMessages((list) =>
              list.map((m) => (m.id === oldUser ? { ...m, id: userMessageId } : m.id === oldAnswer ? { ...m, id: assistantMessageId } : m)),
            );
            userId = userMessageId;
            answerId = assistantMessageId;
          },
          onToken: (token) => patchAnswer(answerId, (m) => ({ ...m, content: m.content + token })),
          onCitations: (citations) => patchAnswer(answerId, (m) => ({ ...m, citations })),
          onDone: () => patchAnswer(answerId, (m) => ({ ...m, streaming: false, status: "COMPLETED" })),
          onError: ({ message }) => patchAnswer(answerId, (m) => ({ ...m, streaming: false, status: "FAILED", error: message })),
        },
        controller.signal,
      );
      return true;
    } catch (err) {
      if (controller.signal.aborted) {
        // Left the conversation mid-answer: the API saves the partial answer as FAILED.
        patchAnswer(answerId, (m) => ({ ...m, streaming: false, status: "FAILED", error: "Stopped." }));
        return true;
      }
      // Refused before the stream started (rate limit, 404, network): drop the placeholders.
      const [u, a] = [userId, answerId];
      setMessages((list) => list.filter((m) => m.id !== u && m.id !== a));
      fail(err);
      return false;
    } finally {
      if (stream.current === controller) stream.current = null;
      setStreaming(false);
      void loadConversations();
    }
  }

  const activeTitle = conversations?.find((c) => c.id === activeId)?.title ?? "";

  return (
    <div className="mx-auto flex h-full max-w-6xl">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex" aria-label="Conversations">
        <div className="p-3">
          <Button variant="secondary" className="w-full" onClick={() => open(null)}>
            New chat
          </Button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {conversations === null ? (
            <p className="flex items-center gap-2 px-2 text-sm text-slate-500"><Spinner /> Loading…</p>
          ) : conversations.length === 0 ? (
            <p className="px-2 text-sm text-slate-500">No chats yet.</p>
          ) : (
            <ul className="space-y-0.5">
              {conversations.map((c) => (
                <li key={c.id} className="group relative">
                  <a
                    href={`/chat/${c.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      open(c.id);
                    }}
                    aria-current={c.id === activeId ? "page" : undefined}
                    className={cx(
                      "block truncate rounded-md py-2 pr-8 pl-3 text-sm",
                      c.id === activeId ? "bg-slate-100 font-medium text-slate-900" : "text-slate-700 hover:bg-slate-50",
                    )}
                  >
                    {conversationTitle(c.title)}
                  </a>
                  <button
                    type="button"
                    onClick={() => void removeConversation(c)}
                    className="absolute top-1.5 right-1.5 rounded px-1.5 text-slate-400 opacity-0 group-hover:opacity-100 hover:text-red-700 focus:opacity-100"
                    aria-label={`Delete chat ${conversationTitle(c.title)}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 md:hidden">
          <Button variant="secondary" onClick={() => open(null)}>New chat</Button>
          {conversations && conversations.length > 0 && (
            <select
              aria-label="Open a chat"
              value={activeId ?? ""}
              onChange={(e) => open(e.target.value || null)}
              className="min-w-0 flex-1 rounded-md bg-white px-2 py-2 text-sm ring-1 ring-slate-300"
            >
              <option value="">Choose a chat…</option>
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>{conversationTitle(c.title)}</option>
              ))}
            </select>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {activeId && activeTitle && <h1 className="text-lg font-semibold">{conversationTitle(activeTitle)}</h1>}
            {threadState === "missing" ? (
              <Alert>This chat doesn&apos;t exist or was deleted.</Alert>
            ) : threadState === "loading" ? (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Spinner /> Loading messages…</p>
            ) : messages.length === 0 ? (
              <div className="py-16 text-center">
                <h2 className="text-lg font-semibold">Ask about your documents</h2>
                <p className="mt-1 text-sm text-slate-600">Answers come only from your uploaded documents, with a citation for each claim.</p>
                {readyCount === 0 && (
                  <p className="mt-4 text-sm text-slate-600">
                    You have no ready documents yet.{" "}
                    <Link href="/documents" className="font-medium text-brand-600 hover:underline">Upload one first</Link>.
                  </p>
                )}
              </div>
            ) : (
              <div aria-live="polite" className="space-y-5">
                {messages.map((m) => (
                  <MessageItem key={m.id} message={m} existingDocumentIds={documentIds} />
                ))}
              </div>
            )}
            <div ref={bottom} />
          </div>
        </div>
        <div className="border-t border-slate-200 bg-slate-50 px-4 py-3">
          <div className="mx-auto max-w-3xl space-y-2">
            {error && <Alert>{error}</Alert>}
            <Composer busy={streaming} disabled={threadState === "missing"} onSend={send} />
          </div>
        </div>
      </section>
    </div>
  );
}
