"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Spinner } from "../ui.tsx";

export const MAX_QUESTION_CHARS = 2_000;

export function Composer({ disabled, busy, onSend }: { disabled?: boolean; busy: boolean; onSend(text: string): Promise<boolean> }) {
  const [text, setText] = useState("");
  const trimmed = text.trim();
  const canSend = !busy && !disabled && trimmed.length > 0 && trimmed.length <= MAX_QUESTION_CHARS;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    const sent = text;
    setText("");
    // Put the question back if it was refused (rate limit, network), so it isn't lost.
    if (!(await onSend(trimmed))) setText(sent);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form onSubmit={submit} className="rounded-xl bg-white p-2 shadow-sm ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-brand-600">
      <label htmlFor="question" className="sr-only">Your question</label>
      <textarea
        id="question"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        maxLength={MAX_QUESTION_CHARS}
        placeholder="Ask a question about your documents…"
        disabled={disabled}
        className="block w-full resize-none border-0 bg-transparent px-2 py-1.5 text-sm placeholder:text-slate-400 focus:outline-none"
      />
      <div className="flex items-center justify-between px-2 pt-1">
        <span className="text-xs text-slate-400" aria-live="polite">
          {busy ? "Answering… you can send your next question when it finishes" : "Enter to send · Shift+Enter for a new line"}
        </span>
        <Button type="submit" disabled={!canSend}>
          {busy && <Spinner />}
          Send
        </Button>
      </div>
    </form>
  );
}
