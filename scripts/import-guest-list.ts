/**
 * Import the retreat's "GUEST LISTS" spreadsheet (STAY and PAID STAY tabs) into
 * VisitRecord, link each visit to its CRM guest where that can be done safely,
 * and write a report of everything that disagrees — inside the sheet, and
 * between the sheet and the CRM.
 *
 *   npx tsx scripts/import-guest-list.ts <guest-lists.xlsx>            # DRY RUN + report
 *   npx tsx scripts/import-guest-list.ts <guest-lists.xlsx> --apply
 *
 * A visit is linked to a guest only when the phone (or email) matches AND the
 * names could be the same person: the sheet often lists the booker's number for
 * a whole party, and a wrong link would put one person's visits on another.
 *
 * Writes nothing but VisitRecord rows: no guests, leads, stays or UHIDs are
 * created or changed. Safe to re-run — rows are matched by sourceKey. A row
 * that is on a room booking, or that somebody corrected in the CRM, keeps what
 * the CRM says; only its spreadsheet row numbers are refreshed. A visit the
 * sheet lists for the first time after a booking already added it is joined to
 * that row.
 *
 * The report holds personal data; it goes to form-audit/ (git-ignored).
 */

import fs from "node:fs";
import path from "node:path";
import XLSX from "xlsx";
import type { SheetRow, VisitDraft } from "../src/lib/guest-list-sheet";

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

const COLUMNS: [keyof SheetRow, RegExp][] = [
  ["arrival", /^ARRIVAL/i],
  ["departure", /^DEPA/i],
  ["name", /GUEST NAME/i],
  ["phone", /MOBILE/i],
  ["email", /EMAIL/i],
  ["nationality", /NATIONALITY/i],
  ["occupancy", /OCCUPANCY/i],
  ["nights", /NIGHTS/i],
  ["payment", /PAID/i],
  ["age", /^AGE$/i],
  ["reference", /^REFERENCE/i],
  ["comments", /^COMMENT/i],
  ["location", /^LOCATION/i],
  ["retarget", /RETARGET/i],
  ["otherProperties", /OTHER PROPERT/i],
];
const REQUIRED: (keyof SheetRow)[] = ["arrival", "departure", "name", "phone", "nights", "payment"];

function readTab(wb: XLSX.WorkBook, tab: string): SheetRow[] {
  const ws = wb.Sheets[tab];
  if (!ws) throw new Error(`the workbook has no "${tab}" tab`);
  const range = XLSX.utils.decode_range(ws["!ref"]!);
  const address = (c: number, r: number) => XLSX.utils.encode_cell({ c, r });

  let headerRow = -1;
  for (let r = 0; r <= Math.min(range.e.r, 30) && headerRow < 0; r++) {
    for (let c = 0; c <= range.e.c; c++) if (String(ws[address(c, r)]?.v ?? "").trim().toUpperCase() === "SL NO") headerRow = r;
  }
  if (headerRow < 0) throw new Error(`"${tab}": no header row (looked for "SL NO")`);

  const at = new Map<keyof SheetRow, number>();
  for (let c = 0; c <= range.e.c; c++) {
    const title = String(ws[address(c, headerRow)]?.v ?? "").trim();
    for (const [key, pattern] of COLUMNS) if (!at.has(key) && pattern.test(title)) at.set(key, c);
  }
  const missing = REQUIRED.filter((k) => !at.has(k));
  if (missing.length) throw new Error(`"${tab}": missing column(s) ${missing.join(", ")}`);

  // A merged cell holds its value in the top cell only; it applies to every row it spans.
  const mergedTop = new Map<string, { r: number; rows: number }>();
  for (const m of ws["!merges"] ?? []) {
    if (m.s.c !== m.e.c) continue;
    for (let r = m.s.r; r <= m.e.r; r++) mergedTop.set(address(m.s.c, r), { r: m.s.r, rows: m.e.r - m.s.r + 1 });
  }

  const out: SheetRow[] = [];
  for (let r = headerRow + 1; r <= range.e.r; r++) {
    const text = (key: keyof SheetRow): string => {
      const c = at.get(key);
      if (c === undefined) return "";
      const cell = ws[address(c, mergedTop.get(address(c, r))?.r ?? r)];
      if (!cell) return "";
      // Dates are read from what the cell SHOWS (that is what was typed); long
      // phone numbers from the value, which the display may shorten.
      if (key === "arrival" || key === "departure") return String(cell.w ?? cell.v ?? "");
      return String(cell.v ?? "");
    };
    const occupancyMerge = at.has("occupancy") ? mergedTop.get(address(at.get("occupancy")!, r)) : undefined;
    const row = Object.fromEntries(COLUMNS.map(([key]) => [key, text(key)])) as unknown as SheetRow;
    row.row = r + 1;
    row.partyKey = occupancyMerge && occupancyMerge.rows > 1 ? `${tab}:${occupancyMerge.r + 1}` : null;
    out.push(row);
  }
  return out;
}

const IST_TODAY = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const csv = (rows: (string | number | null | undefined)[][]) =>
  rows.map((r) => r.map((v) => {
    let s = String(v ?? "");
    // A leading = + - @ would be run as a formula when the CSV is opened.
    if (/^[=@+\-]/.test(s) && !/^\+\d+$/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n") + "\n";

async function main() {
  loadEnv();
  const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const apply = process.argv.includes("--apply");
  if (!file) throw new Error("usage: import-guest-list.ts <guest-lists.xlsx> [--apply]");

  const { prisma } = await import("../src/lib/prisma");
  const { draftsFromRows, mergeTabs, nameKey, genderFromTitle } = await import("../src/lib/guest-list-sheet");
  const { samePerson } = await import("../src/lib/shared-contact");
  const { isBookingOnly, matchVisitRow } = await import("../src/lib/stay-visits");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);
  const wb = XLSX.readFile(file, { cellNF: true });
  const stay = draftsFromRows(readTab(wb, "STAY"), "stay");
  const paid = draftsFromRows(readTab(wb, "PAID STAY"), "paid");
  const visits = mergeTabs(stay, paid);
  const onBoth = visits.filter((v) => v.staySheetRow && v.paidSheetRow).length;
  console.log(`STAY tab guest rows      : ${stay.length}`);
  console.log(`PAID STAY tab guest rows : ${paid.length}`);
  console.log(`  on both tabs           : ${onBoth}`);
  console.log(`  only on PAID STAY      : ${visits.filter((v) => !v.staySheetRow).length}`);
  console.log(`visits                   : ${visits.length}`);

  // ── Link to CRM guests ──────────────────────────────────────────────────
  const guests = await prisma.guest.findMany({
    where: { deletedAt: null },
    select: {
      id: true, fullName: true, phone: true, email: true, gender: true, dateOfBirth: true, customFields: true,
      enquiries: { where: { deletedAt: null }, select: { stage: true, preferredCheckIn: true } },
    },
  });
  type G = (typeof guests)[number];
  const byPhone = new Map<string, G[]>();
  const byEmail = new Map<string, G[]>();
  const add = (m: Map<string, G[]>, k: string | null | undefined, g: G) => {
    if (!k) return;
    const list = m.get(k) ?? [];
    if (!list.includes(g)) list.push(g);
    m.set(k, list);
  };
  for (const g of guests) {
    add(byPhone, g.phone, g);
    add(byPhone, (g.customFields as { sharedPhone?: string } | null)?.sharedPhone, g);
    add(byEmail, g.email?.toLowerCase(), g);
  }
  const bestByName = (candidates: G[], name: string): G | null =>
    candidates.find((g) => nameKey(g.fullName) === nameKey(name)) ?? candidates.find((g) => samePerson(g.fullName, name)) ?? null;

  const linked = new Map<string, { guest: G; by: "phone" | "email" }>();
  const nameClash: { v: VisitDraft; crm: string; by: string }[] = [];
  for (const v of visits) {
    const phoneOwners = v.phone ? byPhone.get(v.phone) ?? [] : [];
    const emailOwners = v.email ? byEmail.get(v.email) ?? [] : [];
    const onPhone = bestByName(phoneOwners, v.guestName);
    const onEmail = onPhone ? null : bestByName(emailOwners, v.guestName);
    if (onPhone) linked.set(v.sourceKey, { guest: onPhone, by: "phone" });
    else if (onEmail) linked.set(v.sourceKey, { guest: onEmail, by: "email" });
    else if (phoneOwners.length) nameClash.push({ v, crm: phoneOwners.map((g) => g.fullName).join(" / "), by: `phone ${v.phone}` });
    else if (emailOwners.length) nameClash.push({ v, crm: emailOwners.map((g) => g.fullName).join(" / "), by: `email ${v.email}` });
  }
  console.log(`linked to a CRM guest    : ${linked.size}  (${new Set([...linked.values()].map((l) => l.guest.id)).size} guests)`);
  console.log(`number/email is another name in CRM (not linked) : ${nameClash.length}`);
  console.log(`not found in CRM         : ${visits.length - linked.size - nameClash.length}`);

  // ── Conflicts with the CRM ──────────────────────────────────────────────
  type Finding = { kind: string; visit: VisitDraft; crmGuest: string; detail: string };
  const findings: Finding[] = [];
  for (const c of nameClash) findings.push({ kind: "Different name on this number/email", visit: c.v, crmGuest: c.crm, detail: `CRM has ${c.by} under "${c.crm}"` });

  const arrived = (v: VisitDraft) => !v.didNotArrive && !!v.arrivalDate && v.arrivalDate <= IST_TODAY;
  const STAGE_CONSISTENT = new Set(["booking_confirmed", "converted"]);
  for (const v of visits) {
    const link = linked.get(v.sourceKey);
    if (!link) continue;
    const g = link.guest;
    const push = (kind: string, detail: string) => findings.push({ kind, visit: v, crmGuest: g.fullName, detail });
    if (v.email && g.email && v.email !== g.email.toLowerCase()) push("Email differs", `sheet ${v.email}, CRM ${g.email}`);
    if (v.age !== null && g.dateOfBirth && v.arrivalDate) {
      const crmAge = Math.floor((Date.parse(v.arrivalDate) - g.dateOfBirth.getTime()) / (365.25 * 86_400_000));
      if (Math.abs(crmAge - v.age) > 2) push("Age differs", `sheet says ${v.age} at the visit; CRM birth date ${g.dateOfBirth.toISOString().slice(0, 10)} gives ${crmAge}`);
    }
    const titled = genderFromTitle(v.guestName);
    const crmGender = g.gender?.toLowerCase();
    if (titled && (crmGender === "male" || crmGender === "female") && titled !== crmGender) push("Gender differs", `sheet title suggests ${titled}, CRM says ${crmGender}`);

    const stages = g.enquiries.map((e) => e.stage);
    if (arrived(v) && !stages.some((s) => STAGE_CONSISTENT.has(s))) {
      push(
        !stages.length ? "Stayed, but has no live lead" : stages.every((s) => s === "lost" || s === "non_leads") ? "Stayed, but lead is Lost / Non-lead" : "Stayed, but lead is still before Booking Confirmed",
        stages.length ? `lead stage: ${[...new Set(stages)].join(", ")}` : "no lead",
      );
    }
    if (!v.didNotArrive && v.arrivalDate && v.arrivalDate > IST_TODAY && !stages.some((s) => STAGE_CONSISTENT.has(s) || s === "payment_received")) {
      push("Upcoming booking on the sheet, lead not booked", stages.length ? `lead stage: ${[...new Set(stages)].join(", ")}` : "no lead");
    }
  }
  const visitedGuestIds = new Set([...linked.values()].map((l) => l.guest.id));
  const convertedWithoutVisit = guests.filter((g) => g.enquiries.some((e) => e.stage === "converted") && !visitedGuestIds.has(g.id));

  const counts = new Map<string, number>();
  for (const f of findings) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  console.log("\nConflicts with the CRM:");
  for (const [kind, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${kind}`);
  console.log(`  ${String(convertedWithoutVisit.length).padStart(5)}  CRM says Converted, but no visit on the sheet`);

  const issueKinds = new Map<string, number>();
  for (const v of visits) for (const i of v.issues) {
    const k = i.replace(/".*?"/g, "…").replace(/\d{2}\/\d{2}\/\d{4}/g, "<date>").replace(/\+\d+/g, "<phone>").replace(/\S+@\S+/g, "<email>");
    issueKinds.set(k, (issueKinds.get(k) ?? 0) + 1);
  }
  console.log("\nProblems inside the sheet:");
  for (const [kind, n] of [...issueKinds].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${kind}`);

  const byMonth = new Map<string, number>();
  for (const v of visits) byMonth.set(v.arrivalDate?.slice(0, 7) ?? "undated", (byMonth.get(v.arrivalDate?.slice(0, 7) ?? "undated") ?? 0) + 1);
  console.log("\nVisits by arrival month:", [...byMonth].sort().map(([m, n]) => `${m}:${n}`).join("  "));

  // ── Report files ────────────────────────────────────────────────────────
  const dir = path.resolve(process.cwd(), "form-audit");
  fs.mkdirSync(dir, { recursive: true });
  const rowsOf = (v: VisitDraft) => [v.staySheetRow, v.paidSheetRow];
  fs.writeFileSync(path.join(dir, "visits-crm-conflicts.csv"), csv([
    ["conflict", "sheet_name", "crm_name", "phone", "arrival", "detail", "stay_row", "paid_stay_row"],
    ...findings.sort((a, b) => a.kind.localeCompare(b.kind) || (a.visit.arrivalDate ?? "").localeCompare(b.visit.arrivalDate ?? ""))
      .map((f) => [f.kind, f.visit.guestName, f.crmGuest, f.visit.phone, f.visit.arrivalDate, f.detail, ...rowsOf(f.visit)]),
    ...convertedWithoutVisit.map((g) => ["CRM says Converted, but no visit on the sheet", "", g.fullName, g.phone, "", "", "", ""]),
  ]));
  fs.writeFileSync(path.join(dir, "visits-sheet-problems.csv"), csv([
    ["stay_row", "paid_stay_row", "name", "phone", "arrival_read_as", "departure_read_as", "problems"],
    ...visits.filter((v) => v.issues.length).map((v) => [...rowsOf(v), v.guestName, v.phone, v.arrivalDate, v.departureDate, v.issues.join("; ")]),
  ]));
  console.log("\nReports: form-audit/visits-crm-conflicts.csv, form-audit/visits-sheet-problems.csv");

  if (!apply) {
    console.log("\nRe-run with --apply to import.\n");
    await prisma.$disconnect();
    return;
  }

  let created = 0;
  let updated = 0;
  let kept = 0;
  let joined = 0;
  const rows = await prisma.visitRecord.findMany();
  const existing = new Map(rows.map((r) => [r.sourceKey, r]));
  const fromBookings = new Set(rows.filter(isBookingOnly));
  for (const v of visits) {
    const link = linked.get(v.sourceKey);
    const row = existing.get(v.sourceKey);
    if (row && (row.stayId || row.editedAt)) {
      await prisma.visitRecord.update({ where: { id: row.id }, data: { staySheetRow: v.staySheetRow, paidSheetRow: v.paidSheetRow } });
      kept++;
      continue;
    }
    const data = {
      ...v,
      arrivalDate: v.arrivalDate ? new Date(`${v.arrivalDate}T00:00:00Z`) : null,
      departureDate: v.departureDate ? new Date(`${v.departureDate}T00:00:00Z`) : null,
      guestId: link?.guest.id ?? null,
      matchedBy: link?.by ?? null,
    };
    // The booking got there first: the sheet's row and the booking's are one visit.
    const booked = row || !v.arrivalDate ? undefined : [...fromBookings].find((b) =>
      b.arrivalDate && matchVisitRow(
        { guestId: b.guestId, name: b.guestName, phone: b.phone },
        b.arrivalDate.toISOString().slice(0, 10),
        [{ guestId: data.guestId, guestName: v.guestName, phone: v.phone, arrivalDate: data.arrivalDate }],
      ),
    );
    if (booked) {
      fromBookings.delete(booked);
      await prisma.visitRecord.update({
        where: { id: booked.id },
        data: {
          sourceKey: v.sourceKey,
          staySheetRow: v.staySheetRow,
          paidSheetRow: v.paidSheetRow,
          details: v.details,
          issues: v.issues,
          nationality: booked.nationality ?? v.nationality,
          age: booked.age ?? v.age,
          paymentType: booked.editedAt || v.paymentType === "unknown" ? booked.paymentType : v.paymentType,
          // What to fall back to if the booking is cancelled or deleted.
          beforeStay: {
            arrivalDate: v.arrivalDate, departureDate: v.departureDate, nights: v.nights, dayVisit: v.dayVisit,
            didNotArrive: v.didNotArrive, occupancy: v.occupancy, roomCode: null, roomCategory: null,
            guestId: data.guestId ?? booked.guestId, matchedBy: data.matchedBy ?? booked.matchedBy, issues: v.issues,
          },
        },
      });
      joined++;
      continue;
    }
    await prisma.visitRecord.upsert({ where: { sourceKey: v.sourceKey }, create: data, update: data });
    if (row) updated++;
    else created++;
  }
  const keys = new Set(visits.map((v) => v.sourceKey));
  const stale = rows.filter((r) => !keys.has(r.sourceKey) && !isBookingOnly(r)).length;
  console.log(`\nimported: ${created} new, ${updated} updated`);
  if (joined) console.log(`${joined} visit(s) joined to the row a room booking had already added`);
  if (kept) console.log(`${kept} visit(s) are on a room booking or were corrected in the CRM — left as the CRM has them`);
  if (stale) console.log(`${stale} visit(s) in the database are no longer on the sheet (changed or removed there) — left in place`);
  console.log("");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
