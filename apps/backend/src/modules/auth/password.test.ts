import { describe, expect, it } from "vitest";
import { DUMMY_HASH, hashPassword, verifyAgainstDummy, verifyPassword } from "./password.ts";

describe("password hashing", () => {
  it("uses argon2id and verifies only the right password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(hash, "correct horse battery")).toBe(true);
    expect(await verifyPassword(hash, "wrong password")).toBe(false);
  });

  it("returns false instead of throwing for a malformed hash", async () => {
    expect(await verifyPassword("not-a-hash", "whatever")).toBe(false);
  });

  it("dummy hash uses the same argon2 parameters as real hashes, so verify costs the same", async () => {
    const params = (hash: string) => hash.split("$").slice(1, 4).join("$"); // algorithm, version, m/t/p
    expect(params(DUMMY_HASH)).toBe(params(await hashPassword("anything")));
  });

  it("dummy verify always fails", async () => {
    expect(await verifyAgainstDummy("documind-dummy-password-for-timing")).toBe(false);
  });
});
