import * as argon2 from "argon2";

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

/** Returns false (never throws) for a wrong password or a malformed hash. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/**
 * A fixed argon2id hash of a throwaway password, made with the same default parameters as
 * hashPassword (a test checks they still match). Precomputed so there is nothing to compute,
 * cache or fail at runtime: every unknown-email login costs exactly one verify, like a real one.
 */
export const DUMMY_HASH = "$argon2id$v=19$m=65536,t=3,p=4$Av0uRHRcrlhCDuYi6HDsLw$qSmpsCsXmj8/0Fq/1bWjN/pHW5r/B227bQioX/2wlvU";

/**
 * Runs a real argon2 verify for logins with an unknown email, so their response time
 * is close to a wrong-password login and doesn't reveal whether the account exists.
 * Always resolves to false.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  await verifyPassword(DUMMY_HASH, password);
  return false;
}
