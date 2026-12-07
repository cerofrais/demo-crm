/**
 * File the Complimentary Doctor Consultation Request forms in the shared inbox
 * that have no pre-arrival record yet — as RECORDS ONLY: no lead is opened or
 * moved. Matches by subject, reads the mailbox read-only, and is safe to re-run
 * (a form that already has a record is skipped).
 *
 *   npx tsx scripts/import-forwarded-consultations.ts            # DRY RUN
 *   npx tsx scripts/import-forwarded-consultations.ts --apply
 */

import fs from "node:fs";
import path from "node:path";

const SUBJECT = "Complimentary Doctor Consultation";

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
  const { readFormEmails } = await import("../src/lib/form-mailbox");
  const { getMailbox } = await import("../src/lib/mailboxes");
  const { resolveMedicalFormGuest } = await import("../src/lib/inbound-mail");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);
  const sales = getMailbox("sales");
  if (!sales) throw new Error("the sales mailbox is not configured");
  const all = await readFormEmails({ mailboxes: [sales], folders: ["INBOX"] });
  // Oldest first, so the first form on a shared number is filed first.
  const emails = all
    .filter((e) => e.subject?.includes(SUBJECT))
    .sort((a, b) => (a.headerDate?.getTime() ?? 0) - (b.headerDate?.getTime() ?? 0));
  console.log(`\n${emails.length} consultation emails in the inbox`);

  for (const email of emails) {
    const when = email.headerDate?.toISOString().slice(0, 10) ?? "?";
    if (!email.submission || !email.messageId) {
      console.log(`  ${when}  UNREADABLE — no name or phone could be read`);
      continue;
    }
    const { fullName, phone } = email.submission.contact;
    const existing = await prisma.healthProfile.findUnique({ where: { sourceMessageId: email.messageId }, select: { id: true } });
    if (existing) {
      console.log(`  ${when}  ${fullName}: already a pre-arrival record`);
      continue;
    }
    const owner = await prisma.guest.findFirst({ where: { phone: phone! }, select: { fullName: true } });
    console.log(`  ${when}  ${fullName} ${phone}: to be added${owner ? ` (number is on "${owner.fullName}")` : " (new number)"}`);
    if (!apply) continue;
    const r = await resolveMedicalFormGuest(email.submission, email.messageId, { openLead: false, historical: true, formDate: email.headerDate ?? email.arrivedAt ?? undefined });
    const written = await prisma.healthProfile.findUnique({ where: { sourceMessageId: email.messageId }, select: { id: true, guest: { select: { id: true, fullName: true } } } });
    if (!written) throw new Error(`the record for ${fullName} was not written`);
    console.log(`        added to "${written.guest.fullName}" (${r.guestId})`);
  }
  console.log("");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
