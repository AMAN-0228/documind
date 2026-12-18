import type { Message } from "@/lib/types.ts";
import { Spinner } from "../ui.tsx";
import { AnswerText } from "./answer-text.tsx";
import { CitationList } from "./citation-list.tsx";

/** A message as shown: `streaming` while the answer arrives; `error` holds the reason a fresh answer failed. */
export type UiMessage = Message & { streaming?: boolean; error?: string };

export function MessageItem({ message, existingDocumentIds }: { message: UiMessage; existingDocumentIds: ReadonlySet<string> | null }) {
  if (message.role === "USER") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-sm whitespace-pre-wrap text-white">{message.content}</p>
      </div>
    );
  }

  return (
    <div className="max-w-[92%]">
      <div className="rounded-2xl rounded-bl-sm bg-white px-4 py-3 text-sm shadow-sm ring-1 ring-slate-200">
        {message.content ? (
          <div>
            <AnswerText text={message.content} />
            {message.streaming && <span className="mt-1 inline-block h-4 w-1.5 animate-pulse bg-slate-400" aria-hidden />}
          </div>
        ) : message.streaming ? (
          <p className="flex items-center gap-2 text-slate-500">
            <Spinner /> Searching your documents…
          </p>
        ) : null}
        {message.status === "FAILED" && !message.streaming && (
          <p className="mt-2 text-xs text-red-700" role="status">
            {message.error ?? "This answer didn't finish."}
            {message.content ? " The text above is incomplete." : ""}
          </p>
        )}
        <CitationList citations={message.citations} existingDocumentIds={existingDocumentIds} />
      </div>
    </div>
  );
}
