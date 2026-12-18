import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalStorage } from "./local-storage.ts";
import { InvalidStorageKeyError } from "./storage.ts";

describe("LocalStorage", () => {
  let root: string;
  let storage: LocalStorage;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "documind-storage-"));
    storage = new LocalStorage(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("writes, reads and deletes a file under nested folders", async () => {
    const key = "workspaces/w1/documents/d1/original.pdf";
    await storage.write(key, Buffer.from("%PDF-1.7"));
    expect((await storage.read(key)).toString()).toBe("%PDF-1.7");

    await storage.delete(key);
    await expect(storage.read(key)).rejects.toThrow();
  });

  it("leaves no temporary files behind", async () => {
    await storage.write("a/b.txt", Buffer.from("x"));
    expect(await readdir(path.join(root, "a"))).toEqual(["b.txt"]);
  });

  it("removes the document's folder once it is empty, but keeps shared parent folders", async () => {
    await storage.write("workspaces/w1/documents/d1/original.pdf", Buffer.from("a"));
    await storage.write("workspaces/w1/documents/d2/original.pdf", Buffer.from("b"));
    await storage.delete("workspaces/w1/documents/d1/original.pdf");
    expect(await readdir(path.join(root, "workspaces/w1/documents"))).toEqual(["d2"]);
  });

  it("keeps a folder that still has other files", async () => {
    await storage.write("a/one.txt", Buffer.from("1"));
    await storage.write("a/two.txt", Buffer.from("2"));
    await storage.delete("a/one.txt");
    expect(await readdir(path.join(root, "a"))).toEqual(["two.txt"]);
  });

  it("treats deleting a missing file as success", async () => {
    await expect(storage.delete("nope/missing.txt")).resolves.toBeUndefined();
  });

  it.each([
    "../escape.txt",
    "a/../../escape.txt",
    "/etc/passwd",
    "a\\b.txt",
    "a//b.txt",
    "./a.txt",
    "a/./b.txt",
    "",
    "a/b c.txt",
    "a/\0.txt",
  ])("rejects unsafe key %j", async (key) => {
    await expect(storage.write(key, Buffer.from("x"))).rejects.toBeInstanceOf(InvalidStorageKeyError);
    await expect(storage.read(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
    await expect(storage.delete(key)).rejects.toBeInstanceOf(InvalidStorageKeyError);
  });
});
