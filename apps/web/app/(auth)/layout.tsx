import { redirect } from "next/navigation";
import { getSession } from "@/lib/session.ts";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getSession()) redirect("/documents");
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <p className="mb-6 text-center text-2xl font-semibold tracking-tight">
          Docu<span className="text-brand-600">Mind</span>
        </p>
        <div className="rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">{children}</div>
        <p className="mt-4 text-center text-xs text-slate-500">Ask questions about your documents. Every answer cites its source.</p>
      </div>
    </div>
  );
}
