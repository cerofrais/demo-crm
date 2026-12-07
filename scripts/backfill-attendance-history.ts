/**
 * Load past days of attendance from TeamOffice's Daily Performance report.
 *
 * The hourly sync keeps today, and the last few days, current. This is for
 * everything before that: it reads each day's report once and stores it, for
 * everybody on the roster. Safe to re-run — it upserts, so a second run
 * refreshes rather than duplicates. One report download per day.
 *
 *   Dry run (reads TeamOffice and the roster, writes nothing):
 *     npx tsx scripts/backfill-attendance-history.ts --months 2
 *   Write it:
 *     npx tsx scripts/backfill-attendance-history.ts --months 2 --apply
 *
 *   --months N        from the first of the month N-1 months back (default 1,
 *                     this month only), up to yesterday
 *   --from yyyy-mm    start at the first of a given month instead
 *   --from yyyy-mm-dd start at a given day instead
 *   --to yyyy-mm-dd   stop at a given day (default: yesterday)
 *
 * Needs the same TEAMOFFICE_* values as the app, and DATABASE_URL pointing at
 * the database to fill (for production, over the SSH tunnel). Reads .env
 * literally, so a space in the username survives. Prints counts only.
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
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  loadEnv();
  const apply = process.argv.includes("--apply");
  const { syncHistory, daysBetween, monthFirstDay } = await import("../src/lib/attendance/history");
  const { istDate } = await import("../src/lib/attendance/portal-client");
  const { prisma } = await import("../src/lib/prisma");

  const today = istDate();
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const from = arg("--from");
  if (from && !/^\d{4}-\d{2}(-\d{2})?$/.test(from)) {
    console.error("--from must look like 2026-05 or 2026-05-14");
    process.exit(2);
  }
  const to = arg("--to") ?? yesterday;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    console.error("--to must look like 2026-05-31");
    process.exit(2);
  }
  const n = Number(arg("--months") ?? 1);
  if (!from && (!Number.isInteger(n) || n < 1 || n > 12)) {
    console.error("--months must be a whole number from 1 to 12");
    process.exit(2);
  }
  let start: string;
  if (from) {
    start = from.length === 7 ? monthFirstDay(from) : from;
  } else {
    const [y, m] = today.split("-").map(Number);
    start = monthFirstDay(new Date(Date.UTC(y, m - 1 - (n - 1), 1)).toISOString().slice(0, 7));
  }
  const days = daysBetween(start, to).filter((d) => d < today);
  if (!days.length) {
    console.error("No days to read: the range is empty or not before today.");
    process.exit(2);
  }

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}: ${days[0]} to ${days[days.length - 1]} (${days.length} days, before ${today})\n`);
  const result = await syncHistory({ days, apply });
  for (const d of result.days) {
    console.log(`  ${d.date}  ${String(d.inReport).padStart(3)} in the report · ${String(d.noPunch).padStart(3)} with no punch record · ${String(d.days).padStart(4)} day rows · ${String(d.changed).padStart(3)} ${apply ? "corrected" : "would change"}`);
  }
  const changed = result.days.reduce((n, d) => n + d.changed, 0);
  console.log(`\n${changed} of ${result.daysWritten} stored rows ${apply ? "were" : "would be"} different from what the daily reports say.`);
  console.log(`${result.daysWritten} day rows ${apply ? "written" : "would be written"}.${apply ? "" : " Re-run with --apply to store them."}\n`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
