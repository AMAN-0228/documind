"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { api, ApiError, isUnauthenticated } from "@/lib/api.ts";
import { fileKind, formatDate, formatFileSize, isInProgress } from "@/lib/format.ts";
import type { DocumentItem } from "@/lib/types.ts";
import { Alert, Button, Spinner, StatusBadge } from "./ui.tsx";

/** How often the list refreshes while a document is QUEUED or PROCESSING. */
export const POLL_MS = 2_000;
const ACCEPT = ".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain";

interface UploadResponse {
  document: DocumentItem;
  duplicateOf?: string;
}

function message(error: unknown): string {
  return error instanceof ApiError ? error.message : "Could not reach the server. Check your connection and try again.";
}

export function DocumentsView() {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<Set<string>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);

  const handleError = useCallback(
    (err: unknown) => {
      if (isUnauthenticated(err)) {
        router.replace("/login");
        return;
      }
      setError(message(err));
    },
    [router],
  );

  const load = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: DocumentItem[] }>("/documents");
      setDocuments(documents);
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll only while something can still change; stop as soon as everything is Ready or Failed.
  const polling = documents?.some((d) => isInProgress(d.processingStatus)) ?? false;
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, load]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api<UploadResponse>("/documents", { method: "POST", body: form });
      if (result.duplicateOf) {
        const original = documents?.find((d) => d.id === result.duplicateOf);
        setNotice(`"${result.document.originalFileName}" has the same content as ${original ? `"${original.title}"` : "a document you already uploaded"}. It was added anyway.`);
      }
      setDocuments((current) => [result.document, ...(current ?? []).filter((d) => d.id !== result.document.id)]);
    } catch (err) {
      handleError(err);
    } finally {
      setUploading(false);
    }
  }

  async function remove(doc: DocumentItem) {
    const ok = window.confirm(
      `Delete "${doc.title}"?\n\nThe file and its search data are removed for good. Earlier answers keep their quoted excerpts.`,
    );
    if (!ok) return;
    setDeleting((s) => new Set(s).add(doc.id));
    setError(null);
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setDocuments((current) => (current ?? []).filter((d) => d.id !== doc.id));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setDocuments((current) => (current ?? []).filter((d) => d.id !== doc.id));
      } else {
        handleError(err);
      }
    } finally {
      setDeleting((s) => {
        const next = new Set(s);
        next.delete(doc.id);
        return next;
      });
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
          <p className="mt-1 text-sm text-slate-600">Upload PDF, DOCX or TXT files (up to 20 MB). Once a document is Ready, ask about it in Chat.</p>
        </div>
        <div>
          <input ref={fileInput} type="file" accept={ACCEPT} className="sr-only" onChange={upload} aria-label="Choose a file to upload" />
          <Button onClick={() => fileInput.current?.click()} disabled={uploading}>
            {uploading && <Spinner />}
            {uploading ? "Uploading…" : "Upload document"}
          </Button>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      {documents === null ? (
        <p className="flex items-center gap-2 text-sm text-slate-600">
          <Spinner /> Loading documents…
        </p>
      ) : documents.length === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <p className="font-medium">No documents yet</p>
          <p className="mt-1 text-sm text-slate-600">Upload a document to start asking questions about it.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs tracking-wide text-slate-500 uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Name</th>
                <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">Type</th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Size</th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Uploaded</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.map((doc) => (
                <tr key={doc.id}>
                  <td className="max-w-xs px-4 py-3">
                    <p className="truncate font-medium" title={doc.originalFileName}>{doc.title}</p>
                    {doc.processingStatus === "FAILED" && doc.processingError && (
                      <p className="mt-0.5 text-xs text-red-700">{doc.processingError}</p>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">{fileKind(doc.mimeType)}</td>
                  <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{formatFileSize(doc.fileSize)}</td>
                  <td className="hidden px-4 py-3 text-slate-600 md:table-cell">{formatDate(doc.createdAt)}</td>
                  <td className="px-4 py-3"><StatusBadge status={doc.processingStatus} /></td>
                  <td className="px-4 py-3 text-right">
                    <Button variant="danger" onClick={() => void remove(doc)} disabled={deleting.has(doc.id)} aria-label={`Delete ${doc.title}`}>
                      {deleting.has(doc.id) ? <Spinner /> : "Delete"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
