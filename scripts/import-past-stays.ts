/**
 * Record past stays — who stayed in which room, with whom, and when — from a
 * spreadsheet (.xlsx / .xls / .csv). The front desk has these in an Excel sheet
 * and a WhatsApp group; this puts them in the room records so the guest page
 * can say which room they were in.
 *
 * Each row becomes a past-stay RECORD: no invoice, no invoice number, no
 * payments, no client email, and the guest's lead is never touched. A guest who
 * is not in the CRM yet is added as a guest (no lead). A second guest becomes a
 * guest record of their own, linked through the stay.
 *
 *   npx tsx scripts/import-past-stays.ts sheet.xlsx                      # dry run: read and check, write nothing
 *   npx tsx scripts/import-past-stays.ts sheet.xlsx --sheet "Oct 2026"   # a named sheet (default: the first)
 *   npx tsx scripts/import-past-stays.ts sheet.xlsx --apply              # record them
 *
 * Columns (any order, names are forgiving — "Guest Name", "Check In", "Room No"…):
 *   Guest · Phone · Email · Room · Check-in · Check-out · Companion · Companion phone ·
 *   Occupancy · Check-in time · Check-out time · Note
 * Dates may be 23/10/2026, 2026-10-23, 23 Oct 2026 or real spreadsheet dates. With
 * no times, a stay runs from 9 am to 9 am (the 24-hour policy).
 *
 * Safe to re-run: a stay already recorded for the same guest, room and check-in
 * date is skipped. A row that clashes with a stay already in the room is
 * reported and skipped, never forced in. Guests are matched by phone, then email,
 * then an exact name; two guests with the same name and no phone to tell them
 * apart are reported rather than guessed at.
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

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  loadEnv();
  const file = process.argv.slice(2).find((a) => !a.startsWith("--") && fs.existsSync(a));
  const apply = process.argv.includes("--apply");
  const sheetName = arg("--sheet");
  if (!file) {
    console.error("Usage: npx tsx scripts/import-past-stays.ts <sheet.xlsx|csv> [--sheet NAME] [--apply]");
    process.exit(1);
  }

  const XLSX = await import("xlsx");
  const { prisma } = await import("../src/lib/prisma");
  const { createStay } = await import("../src/lib/stays");
  const { istDate, fromIst } = await import("../src/lib/stay-billing");
  const { nameKey } = await import("../src/lib/stay-people");
  const { findFileDuplicates, findFileOverlaps, parsePastStayRows } = await import("../src/lib/past-stay-import");

  // ── read the sheet ──────────────────────────────────────────────────────
  // raw: no date guessing. A CSV date such as 03/04/2026 would otherwise be read
  // American-style by the spreadsheet library; as plain text the importer reads it
  // day-first, and real spreadsheet date cells arrive as serial numbers, not
  // timezone-shifted Dates.
  const wb = XLSX.read(fs.readFileSync(file), { type: "buffer", raw: true });
  const name = sheetName ?? wb.SheetNames[0];
  const ws = wb.Sheets[name];
  if (!ws) {
    console.error(`No sheet "${name}". This file has: ${wb.SheetNames.join(", ")}`);
    process.exit(1);
  }
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "", raw: true });

  const rooms = await prisma.room.findMany({ select: { code: true } });
  const parsed = parsePastStayRows(raw, new Set(rooms.map((r) => r.code)));
  const problems = [...parsed.problems];
  const overlaps = findFileOverlaps(parsed.rows);
  const dupes = findFileDuplicates(parsed.rows);
  const bad = new Set([...overlaps, ...dupes].map((p) => p.line));
  for (const p of [...overlaps, ...dupes]) problems.push(p);

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}  ·  ${path.basename(file)} · sheet "${name}"\n`);
  console.log(`  rows read              ${String(raw.length).padStart(5)}`);
  console.log(`  readable               ${String(parsed.rows.length).padStart(5)}`);
  if (parsed.ignoredColumns.length) console.log(`  columns not understood  ${parsed.ignoredColumns.join(", ")}`);

  // ── check each row against the database ─────────────────────────────────
  const actor = { sub: "script:import-past-stays", role: "SYSTEM", name: "Past-stay import" };
  const tally = { recorded: 0, alreadyThere: 0, newGuests: 0, skipped: 0 };
  const lines: string[] = [];

  async function findGuest(r: { guestName: string; phone: string | null; email: string | null }) {
    if (r.phone) {
      const g = await prisma.guest.findUnique({ where: { phone: r.phone }, select: { id: true, fullName: true, deletedAt: true } });
      if (g) return g.deletedAt ? { error: `the guest with phone ${r.phone} was deleted` } : { id: g.id, fullName: g.fullName };
    }
    if (r.email) {
      const g = await prisma.guest.findUnique({ where: { email: r.email }, select: { id: true, fullName: true, deletedAt: true } });
      if (g) return g.deletedAt ? { error: `the guest with email ${r.email} was deleted` } : { id: g.id, fullName: g.fullName };
    }
    const first = nameKey(r.guestName).split(" ")[0];
    if (!first) return null;
    const candidates = await prisma.guest.findMany({
      where: { deletedAt: null, fullName: { contains: first, mode: "insensitive" } },
      select: { id: true, fullName: true, phone: true },
      take: 200,
    });
    const same = candidates.filter((c) => nameKey(c.fullName) === nameKey(r.guestName));
    if (same.length === 1) return { id: same[0].id, fullName: same[0].fullName };
    if (same.length > 1) return { error: `${same.length} guests are called "${r.guestName}" — add a phone number to say which` };
    return null;
  }

  for (const r of parsed.rows) {
    const tag = `line ${String(r.line).padStart(3)}  ${r.guestName} · ${r.roomCode} · ${r.checkInDate} → ${r.checkOutDate}`;
    if (bad.has(r.line)) {
      tally.skipped++;
      lines.push(`  SKIP   ${tag}  (see problems below)`);
      continue;
    }
    const found = await findGuest(r);
    if (found && "error" in found) {
      tally.skipped++;
      problems.push({ line: r.line, problem: found.error ?? "guest problem" });
      lines.push(`  SKIP   ${tag}`);
      continue;
    }

    const checkIn = fromIst(r.checkInDate, r.checkInTime);
    const checkOut = fromIst(r.checkOutDate, r.checkOutTime);
    if (found) {
      // Already recorded? Same guest, room and check-in day.
      const dup = await prisma.stay.findFirst({
        where: { guestId: found.id, roomCode: r.roomCode, checkIn: { gte: new Date(checkIn.getTime() - 12 * 3_600_000), lte: new Date(checkIn.getTime() + 12 * 3_600_000) } },
        select: { id: true },
      });
      if (dup) {
        tally.alreadyThere++;
        lines.push(`  HAVE   ${tag}`);
        continue;
      }
    }
    const clash = await prisma.stay.findFirst({
      where: { roomCode: r.roomCode, status: { in: ["booked", "checked_in", "checked_out"] }, checkIn: { lt: checkOut }, checkOut: { gt: checkIn } },
      select: { checkIn: true, checkOut: true, guest: { select: { fullName: true } } },
    });
    if (clash) {
      tally.skipped++;
      problems.push({
        line: r.line,
        problem: `room ${r.roomCode} already has ${clash.guest.fullName} from ${istDate(clash.checkIn)} to ${istDate(clash.checkOut)}`,
      });
      lines.push(`  SKIP   ${tag}`);
      continue;
    }

    const companionNote = r.companionName ? ` · with ${r.companionName}` : "";
    if (!apply) {
      if (!found) tally.newGuests++;
      tally.recorded++;
      lines.push(`  ${found ? "WOULD " : "WOULD+"} ${tag}${companionNote}${found ? "" : "   (new guest)"}`);
      continue;
    }

    try {
      let guestId = found?.id;
      if (!guestId) {
        const created = await prisma.guest.create({
          data: { fullName: r.guestName, phone: r.phone, email: r.email },
          select: { id: true },
        });
        guestId = created.id;
        tally.newGuests++;
      }
      await createStay(
        {
          guestId,
          recordOnly: true,
          roomCode: r.roomCode,
          occupancy: r.occupancy,
          companionName: r.companionName,
          companionPhone: r.companionPhone,
          checkInDate: r.checkInDate,
          checkInTime: r.checkInTime,
          checkOutDate: r.checkOutDate,
          checkOutTime: r.checkOutTime,
          ratePerNightPaise: 0,
          note: r.note,
        },
        actor,
      );
      tally.recorded++;
      lines.push(`  DONE   ${tag}${companionNote}`);
    } catch (err) {
      tally.skipped++;
      problems.push({ line: r.line, problem: err instanceof Error ? err.message : String(err) });
      lines.push(`  FAIL   ${tag}`);
    }
  }

  console.log(`\n${lines.join("\n")}\n`);
  console.log(`  ${apply ? "recorded" : "would record"}            ${String(tally.recorded).padStart(5)}`);
  console.log(`  already recorded       ${String(tally.alreadyThere).padStart(5)}`);
  console.log(`  ${apply ? "new guests added" : "new guests to add"}      ${String(tally.newGuests).padStart(5)}`);
  console.log(`  skipped                ${String(tally.skipped).padStart(5)}`);

  if (problems.length) {
    problems.sort((a, b) => a.line - b.line);
    console.log(`\n  PROBLEMS — fix these lines in the sheet and run again (they are skipped):\n`);
    for (const p of problems) console.log(`    line ${String(p.line).padStart(3)}  ${p.problem}`);
  }
  console.log(apply ? "\n  Done.\n" : "\n  Re-run with --apply to record them.\n");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
