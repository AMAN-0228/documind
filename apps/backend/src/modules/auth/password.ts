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

let dummyHash: Promise<string> | undefined;

/**
 * Runs a real argon2 verify for logins with an unknown email, so their response time
 * is close to a wrong-password login and doesn't reveal whether the account exists.
 * Always resolves to false.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword("documind-dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
  return false;
}
