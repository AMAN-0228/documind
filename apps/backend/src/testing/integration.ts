import { Redis } from "ioredis";
import { createPrismaClient, type Db } from "../lib/prisma.ts";

/** Defaults match docker-compose.yml; CI overrides them. The database name must end in _test. */
export function testDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? "postgresql://documind:documind@localhost:5432/documind_test";
}

/** Redis database 1, so flushing it between tests never touches development data in database 0. */
export function testRedisUrl(): string {
  return process.env.TEST_REDIS_URL ?? "redis://localhost:6379/1";
}

export function createTestDb(): Db {
  return createPrismaClient(testDatabaseUrl());
}

export function createTestRedis(): Redis {
  return new Redis(testRedisUrl(), { maxRetriesPerRequest: 1 });
}

/** Empties every application table (not the migrations table). */
export async function resetDatabase(db: Db): Promise<void> {
  const rows = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  // Table names come from the catalog, not from input; quoted to be safe with mixed case.
  const list = rows.map((r) => `"${r.tablename.replace(/"/g, '""')}"`).join(", ");
  await db.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}
