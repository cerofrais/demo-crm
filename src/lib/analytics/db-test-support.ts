/**
 * For the opt-in database tests only: refuses anything but a local development
 * database, and runs a test inside a transaction that is always rolled back.
 */
import { Prisma, PrismaClient } from "@prisma/client";

/** Production is reached from the development Mac through a tunnel that also
 *  says "localhost", on port 55432. Refuse it outright. */
export function assertLocalDevDatabase(url: string): void {
  const u = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(u.hostname) || (u.port || "5432") === "55432") {
    throw new Error("ANALYTICS_DB_TEST_URL must be a local development database (and never port 55432)");
  }
}

export function openTestDatabase(url: string): PrismaClient {
  assertLocalDevDatabase(url);
  return new PrismaClient({ datasources: { db: { url } } });
}

class Rollback extends Error {}

export async function rolledBack(db: PrismaClient, body: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
  try {
    await db.$transaction(
      async (tx) => {
        await body(tx);
        throw new Rollback();
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}
