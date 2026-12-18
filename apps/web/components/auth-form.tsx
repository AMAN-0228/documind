"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api.ts";
import { Alert, Button, Input, Spinner } from "./ui.tsx";

type Mode = "login" | "register";

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429 && error.retryAfter) {
      const minutes = Math.ceil(error.retryAfter / 60);
      return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
    return error.message;
  }
  return "Could not reach the server. Check your connection and try again.";
}

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
      ...(mode === "register" ? { name: String(form.get("name") ?? "") } : {}),
    };
    setBusy(true);
    setError(null);
    try {
      await api(mode === "login" ? "/auth/login" : "/auth/register", { method: "POST", json: body });
      router.replace("/documents");
      router.refresh();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const isRegister = mode === "register";
  return (
    <form onSubmit={submit} className="space-y-4" noValidate={false}>
      <h1 className="text-xl font-semibold">{isRegister ? "Create your account" : "Log in to DocuMind"}</h1>
      {error && <Alert>{error}</Alert>}
      {isRegister && (
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Name</span>
          <Input name="name" autoComplete="name" required maxLength={100} />
        </label>
      )}
      <label className="block space-y-1">
        <span className="text-sm font-medium text-slate-700">Email</span>
        <Input name="email" type="email" autoComplete="email" required />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-slate-700">Password</span>
        <Input
          name="password"
          type="password"
          autoComplete={isRegister ? "new-password" : "current-password"}
          required
          minLength={isRegister ? 8 : undefined}
          maxLength={128}
        />
        {isRegister && <span className="text-xs text-slate-500">At least 8 characters.</span>}
      </label>
      <Button type="submit" className="w-full" disabled={busy}>
        {busy && <Spinner />}
        {isRegister ? "Create account" : "Log in"}
      </Button>
      <p className="text-center text-sm text-slate-600">
        {isRegister ? "Already have an account? " : "New to DocuMind? "}
        <Link href={isRegister ? "/login" : "/register"} className="font-medium text-brand-600 hover:underline">
          {isRegister ? "Log in" : "Create an account"}
        </Link>
      </p>
    </form>
  );
}
