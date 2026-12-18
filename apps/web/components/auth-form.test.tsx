import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch } from "@/test/fetch-mock.ts";
import { router } from "@/test/navigation-mock.ts";
import { AuthForm } from "./auth-form.tsx";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

async function fillLogin() {
  await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "correct horse");
  await userEvent.click(screen.getByRole("button", { name: "Log in" }));
}

describe("AuthForm", () => {
  it("logs in and goes to the documents page", async () => {
    const { calls } = mockFetch({ "POST /api/auth/login": () => json({ user: { id: "u", email: "ada@example.com", name: "Ada" } }) });
    render(<AuthForm mode="login" />);
    await fillLogin();
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ email: "ada@example.com", password: "correct horse" });
    expect(router.replace).toHaveBeenCalledWith("/documents");
  });

  it("shows the API's message on wrong credentials", async () => {
    mockFetch({ "POST /api/auth/login": () => json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect" } }, 401) });
    render(<AuthForm mode="login" />);
    await fillLogin();
    expect((await screen.findByRole("alert")).textContent).toBe("Email or password is incorrect");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("says when to try again after too many attempts", async () => {
    mockFetch({ "POST /api/auth/login": () => json({ error: { code: "RATE_LIMITED", message: "Too many attempts" } }, 429, { "retry-after": "600" }) });
    render(<AuthForm mode="login" />);
    await fillLogin();
    expect((await screen.findByRole("alert")).textContent).toBe("Too many attempts. Try again in 10 minutes.");
  });

  it("registers with name, email and password", async () => {
    const { calls } = mockFetch({ "POST /api/auth/register": () => json({ user: { id: "u", email: "ada@example.com", name: "Ada" } }, 201) });
    render(<AuthForm mode="register" />);
    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.type(screen.getByLabelText("Email"), "ada@example.com");
    await userEvent.type(screen.getByLabelText(/^Password/), "correct horse");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ email: "ada@example.com", password: "correct horse", name: "Ada" });
    expect(router.replace).toHaveBeenCalledWith("/documents");
  });
});
