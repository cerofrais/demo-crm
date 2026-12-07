/** Runs a widget against the database. Server only. */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildCoverageQuery, buildDataQuery, type CoverageRow, type DataRow } from "./query";
import type { WidgetResult } from "./result";
import type { Widget } from "./schema";
import { shapeResult } from "./shape";

const STATEMENT_TIMEOUT_MS = 15_000;

type RawClient = Pick<PrismaClient, "$queryRaw">;

/** Both queries on a client the caller supplies — a transaction here, or a
 *  rolled-back one in the database check. */
export async function queryWidget(
  db: RawClient | Prisma.TransactionClient,
  widget: Widget,
  now: Date,
  opts: { full?: boolean } = {},
): Promise<WidgetResult> {
  const rows = await db.$queryRaw<DataRow[]>(buildDataQuery(widget, now, opts));
  const [coverage] = await db.$queryRaw<CoverageRow[]>(buildCoverageQuery(widget, now));
  return shapeResult(widget, rows, coverage, now);
}

export async function runWidget(widget: Widget, opts: { full?: boolean } = {}): Promise<WidgetResult> {
  const now = new Date();
  return prisma.$transaction(
    async (tx) => {
      // Read only, and bounded: the CRM and the message pipeline share this
      // database. READ ONLY must be the first statement in the transaction.
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      return queryWidget(tx, widget, now, opts);
    },
    // A dashboard asks for several widgets at once; waiting for a connection
    // is normal, not a failure.
    { timeout: 2 * STATEMENT_TIMEOUT_MS + 5_000, maxWait: 15_000 },
  );
}
