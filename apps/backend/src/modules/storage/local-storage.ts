import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidKey, InvalidStorageKeyError, type StorageProvider } from "./storage.ts";

/** Stores files under `rootDir` (STORAGE_DIR), which must not be a public web directory. */
export class LocalStorage implements StorageProvider {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
  }

  /** Validates the key, then checks the resolved path is still inside the root as a second guard. */
  private resolve(key: string): string {
    assertValidKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new InvalidStorageKeyError(key);
    return full;
  }

  async write(key: string, bytes: Buffer): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    // Write then rename, so a crash mid-write never leaves a truncated file under the real key.
    const temp = `${full}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, bytes, { flag: "wx" });
      await rename(temp, full);
    } catch (err) {
      await rm(temp, { force: true });
      throw err;
    }
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  /**
   * Removes the file (a missing file is fine) and then its folder if that is now empty: each
   * document has a folder of its own (workspaces/{w}/documents/{d}/), so purging leaves no empty
   * folders behind. Shared parent folders are kept, so a parallel upload never loses its folder.
   */
  async delete(key: string): Promise<void> {
    const full = this.resolve(key);
    await rm(full, { force: true });
    const folder = path.dirname(full);
    if (folder === this.root) return;
    await rmdir(folder).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT" && err.code !== "ENOTEMPTY" && err.code !== "EEXIST") throw err;
    });
  }
}
