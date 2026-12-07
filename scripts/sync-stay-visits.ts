/**
 * Bring Visit History up to date with every room booking — once, for bookings
 * made before the two were linked, and again if a "visit history was not
 * updated" error is ever logged. Safe to re-run.
 *
 *   npx tsx scripts/sync-stay-visits.ts            # DRY RUN
 *   npx tsx scripts/sync-stay-visits.ts --apply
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
  const { previewStayVisits, syncStayVisits } = await import("../src/lib/stay-visits");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);
  // Cancelled ones too: a cancellation that failed to reach the list is mended here.
  const stays = await prisma.stay.findMany({
    orderBy: { checkIn: "asc" },
    select: { id: true, roomCode: true, status: true, checkIn: true, guest: { select: { fullName: true } } },
  });
  const tally = { create: 0, update: 0, delete: 0, failed: 0 };
  for (const s of stays) {
    const actions = await previewStayVisits(prisma, s.id);
    if (!actions.length) continue;
    console.log(`${s.checkIn.toISOString().slice(0, 10)}  ${s.roomCode}  ${s.status.padEnd(11)} ${s.guest.fullName}`);
    for (const a of actions) {
      tally[a.kind]++;
      if (a.kind === "create") console.log(`    add a row for ${String(a.data.guestName)}`);
      else if (a.kind === "delete") console.log(`    remove row ${a.id}`);
      else {
        const row = await prisma.visitRecord.findUnique({ where: { id: a.id }, select: { guestName: true, stayId: true } });
        const note = Array.isArray(a.data.issues) ? ` (${a.data.issues.at(-1)})` : "";
        console.log(`    ${row?.stayId ? "refresh" : "take over the list row"} ${row?.guestName}${note}`);
      }
    }
    if (!apply) continue;
    try {
      await syncStayVisits(s.id);
    } catch (err) {
      tally.failed++;
      console.log(`    FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\nbookings: ${stays.length} · rows added ${tally.create}, updated ${tally.update}, removed ${tally.delete} · failed ${tally.failed}`);
  if (!apply) console.log("\nRe-run with --apply to write.\n");
  await prisma.$disconnect();
  if (tally.failed) process.exit(1);
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
