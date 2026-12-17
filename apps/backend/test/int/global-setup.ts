import { execFileSync } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { testDatabaseUrl } from "../../src/testing/integration.ts";

/**
 * Runs once before the integration suite: creates the test database if it's missing and applies
 * every migration with `prisma migrate deploy`, the same command production uses. This is also
 * the check that the hand-written init migration (pgvector, HNSW index, check constraints) applies.
 */
export default async function setup(): Promise<void> {
  const url = new URL(testDatabaseUrl());
  const dbName = url.pathname.slice(1);
  if (!/^[a-z0-9_]*_test$/.test(dbName)) {
    // Every test truncates all tables; refuse to point that at a non-test database.
    throw new Error(`Integration tests only run against a database whose name ends in _test (got "${dbName}")`);
  }

  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    // CREATE DATABASE can't take a bind parameter; dbName is checked against a strict pattern above.
    if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await client.end();
  }

  const backendDir = path.resolve(import.meta.dirname, "../..");
  execFileSync(path.join(backendDir, "node_modules/.bin/prisma"), ["migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: "inherit",
  });
}
