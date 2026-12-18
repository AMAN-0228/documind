"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/api.ts";
import type { User } from "@/lib/types.ts";
import { Button, cx } from "./ui.tsx";

const NAV = [
  { href: "/documents", label: "Documents" },
  { href: "/chat", label: "Chat" },
];

export function AppShell({ user, children }: { user: User; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  async function logout() {
    setLeaving(true);
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
          <Link href="/documents" className="text-base font-semibold tracking-tight">
            Docu<span className="text-brand-600">Mind</span>
          </Link>
          <nav className="flex gap-1" aria-label="Main">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname.startsWith(item.href) ? "page" : undefined}
                className={cx(
                  "rounded-md px-3 py-1.5 text-sm font-medium",
                  pathname.startsWith(item.href) ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:text-slate-900",
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm text-slate-600 sm:inline" title={user.email}>
              {user.name}
            </span>
            <Button variant="secondary" onClick={logout} disabled={leaving}>
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main className="min-h-0 flex-1">{children}</main>
    </div>
  );
}
