/**
 * READ-ONLY audit: the pre-booking screening-form emails in the mailbox versus
 * what the CRM holds (health records and leads).
 *
 * Answers "were all the old forms synced?" and "who is missing a lead?" without
 * changing anything:
 *   - the mailbox is opened read-only (EXAMINE) and fetched with BODY.PEEK — no
 *     flag is set, nothing moved, and the live poller's UID cursor is untouched;
 *   - the database is only ever SELECTed.
 *
 * Per form it reports, against the 1 Aug 2026 cutoff (older of form date and
 * arrival date): never ingested, stored without a health record, record on the
 * wrong person's card, a different person on a shared phone with no card of
 * their own, and a card with no lead.
 *
 *   npx tsx scripts/audit-form-emails.ts                         # INBOX + All Mail, whole history
 *   npx tsx scripts/audit-form-emails.ts --since 2026-06-01      # narrower
 *   npx tsx scripts/audit-form-emails.ts --folders INBOX         # one folder
 *   npx tsx scripts/audit-form-emails.ts --out ./form-audit      # report location (default ./form-audit)
 *
 * Writes <out>/report.md and <out>/report.json. The reports hold guest names
 * and phone numbers — they are git-ignored; keep them off shared drives.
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
  const since = arg("--since") ? new Date(arg("--since")!) : undefined;
  const folders = arg("--folders")?.split(",").map((f) => f.trim()).filter(Boolean);
  const out = path.resolve(arg("--out") ?? "form-audit");

  const { readFormEmails } = await import("../src/lib/form-mailbox");
  const { auditForms, renderMarkdown, summarise, unusableForms } = await import("../src/lib/form-audit");
  const { prisma } = await import("../src/lib/prisma");

  console.log("Reading the mailbox (read-only)…");
  const emails = await readFormEmails({ since, folders, onProgress: (m) => console.log("  " + m) });
  const forms = emails.filter((e) => e.submission);
  console.log(`  ${emails.length} candidate emails, ${forms.length} parse as a form`);
  const unparsed = emails.filter((e) => !e.submission);
  if (unparsed.length) console.log(`  ${unparsed.length} did not parse (replies, or a form missing a name or phone)`);

  console.log("Comparing with the database (select only)…");
  const rows = await auditForms(emails);
  const s = summarise(rows);
  const unusable = unusableForms(emails);

  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "report.md"), renderMarkdown(rows, undefined, unusable));
  fs.writeFileSync(
    path.join(out, "report.json"),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        summary: s,
        rows,
        unusable,
        unparsed: unparsed.map((e) => ({ messageId: e.messageId, subject: e.subject, headerDate: e.headerDate, arrivedAt: e.arrivedAt, folder: e.folder })),
      },
      null,
      2,
    ),
  );

  console.log("\nSummary");
  for (const [k, v] of Object.entries(s)) console.log(`  ${k.padEnd(26)} ${v}`);
  console.log(`  ${"no-usable-phone".padEnd(26)} ${unusable.length}`);
  console.log(`\nReport written to ${out}/report.md and report.json\n`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
