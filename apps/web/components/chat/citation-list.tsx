"use client";

import { useState } from "react";
import { formatPages } from "@/lib/format.ts";
import type { Citation } from "@/lib/types.ts";
import { cx } from "../ui.tsx";

/**
 * Chips under an answer: label, document title and pages. A chip opens the quoted excerpt.
 * A source whose document was deleted keeps its snapshot but is marked "Document deleted" (D-21).
 * `existingDocumentIds` is null until the document list has loaded; nothing is marked deleted meanwhile.
 */
export function CitationList({ citations, existingDocumentIds }: { citations: Citation[]; existingDocumentIds: ReadonlySet<string> | null }) {
  const [open, setOpen] = useState<string | null>(null);
  if (citations.length === 0) return null;
  const selected = citations.find((c) => c.label === open);

  return (
    <div className="mt-3 space-y-2">
      <ul className="flex flex-wrap gap-2" aria-label="Sources">
        {citations.map((citation) => {
          const deleted = existingDocumentIds !== null && !existingDocumentIds.has(citation.documentId);
          const pages = formatPages(citation);
          const isOpen = open === citation.label;
          return (
            <li key={citation.label}>
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : citation.label)}
                aria-expanded={isOpen}
                className={cx(
                  "inline-flex max-w-xs items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 transition-colors",
                  deleted ? "bg-slate-50 text-slate-500 ring-slate-200" : "bg-brand-50 text-brand-700 ring-brand-100 hover:bg-brand-100",
                  isOpen && "ring-2",
                )}
              >
                <span className="font-semibold">{citation.label}</span>
                <span className={cx("truncate", deleted && "line-through")}>{citation.documentTitle}</span>
                {pages && <span className="shrink-0 text-slate-500">{pages}</span>}
                {deleted && <span className="shrink-0 font-medium">Document deleted</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {selected && (
        <blockquote className="rounded-md border-l-4 border-brand-100 bg-white px-3 py-2 text-sm text-slate-700 ring-1 ring-slate-200">
          <p className="mb-1 text-xs font-medium text-slate-500">
            {selected.label} · {selected.documentTitle}
            {formatPages(selected) && ` · ${formatPages(selected)}`}
          </p>
          <p className="whitespace-pre-wrap">{selected.excerpt}</p>
        </blockquote>
      )}
    </div>
  );
}
