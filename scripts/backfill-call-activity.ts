/**
 * Add the missing "Call made — no response" rows for past outbound calls.
 *
 * Until 2026-11-27 an unanswered call was finalized by the guest-leg webhook,
 * and the webhook that writes the log row then skipped it. The Call rows are
 * intact, so each missing row is rebuilt from its call: same staff member, same
 * lead, dated when the call ended. Rows are marked metadata.backfilled.
 *
 *   npx tsx scripts/backfill-call-activity.ts           # DRY RUN
 *   npx tsx scripts/backfill-call-activity.ts --apply
 *
 * Safe to re-run: a call that has a row is skipped.
 */

import fs from "node:fs";
import path from "node:path";

function loadEnv(): void {
  const file = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

async function main() {
  loadEnv();
  const apply = process.argv.includes("--apply");
  const { prisma } = await import("../src/lib/prisma");
  const { unloggedCalls } = await import("../src/lib/call-activity");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);

  // Every outbound call, not only the unanswered ones: an old log row has to be
  // paired with the call it really belongs to before the gaps mean anything.
  const calls = await prisma.call.findMany({
    where: { direction: "outbound", guestId: { not: null }, repKeycloakId: { not: null } },
    select: {
      id: true, status: true, guestId: true, enquiryId: true, repKeycloakId: true, repName: true,
      customerPhone: true, durationSec: true, startedAt: true, endedAt: true, answeredAt: true,
    },
  });
  const rows = await prisma.activity.findMany({
    where: { actionType: "call_made" },
    select: { guestId: true, actorSub: true, createdAt: true, metadata: true },
  });
  const missing = unloggedCalls(
    calls.map((c) => ({ ...c, guestId: c.guestId!, repKeycloakId: c.repKeycloakId!, finishedAt: c.endedAt ?? c.startedAt })),
    rows.map((r) => ({ ...r, callId: (r.metadata as { callId?: string } | null)?.callId ?? null })),
  ).filter((c) => c.status === "no_answer");

  const roles = new Map(
    (await prisma.staffProfile.findMany({ select: { keycloakId: true, role: true } })).map((s) => [s.keycloakId, s.role as string]),
  );
  const byRep = new Map<string, number>();
  for (const c of missing) byRep.set(c.repName ?? "Staff", (byRep.get(c.repName ?? "Staff") ?? 0) + 1);

  const times = missing.map((c) => c.finishedAt.getTime()).sort((a, b) => a - b);
  console.log(`outbound calls      : ${calls.length}`);
  console.log(`existing log rows   : ${rows.length}`);
  console.log(`unanswered, no row  : ${missing.length}`);
  if (times.length) console.log(`from … to           : ${new Date(times[0]).toISOString().slice(0, 10)} … ${new Date(times[times.length - 1]).toISOString().slice(0, 10)}`);
  console.log(`  of which the staff phone never picked up: ${missing.filter((c) => !c.answeredAt).length}`);
  console.log(`  not on any lead                         : ${missing.filter((c) => !c.enquiryId).length}`);
  for (const [name, n] of [...byRep].sort((a, b) => b[1] - a[1])) console.log(`    ${String(n).padStart(5)}  ${name}`);

  if (!apply) {
    console.log("\nRe-run with --apply to add them.\n");
    await prisma.$disconnect();
    return;
  }

  let added = 0;
  for (let i = 0; i < missing.length; i += 500) {
    const res = await prisma.activity.createMany({
      data: missing.slice(i, i + 500).map((c) => ({
        guestId: c.guestId,
        enquiryId: c.enquiryId,
        actorSub: c.repKeycloakId,
        actorRole: roles.get(c.repKeycloakId) ?? "STAFF",
        actorName: c.repName ?? "Staff",
        actionType: "call_made",
        createdAt: c.finishedAt,
        metadata: {
          callId: c.id,
          status: c.status,
          durationSec: c.durationSec,
          customerPhone: c.customerPhone,
          repAnswered: c.answeredAt !== null,
          guestAnswered: false,
          backfilled: true,
        },
      })),
    });
    added += res.count;
  }
  console.log(`\nadded ${added} rows\n`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
