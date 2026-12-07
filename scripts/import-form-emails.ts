/**
 * Bring the screening-form emails that never reached the CRM in as health records
 * — and as leads, for the forms that should have one.
 *
 * The mailbox holds screening forms back to December 2024; the CRM only started
 * ingesting them in 2026, and a large block of older ones used an earlier layout
 * that the parser could not read (see legacyFormLabels). This reads them straight
 * from the mailbox (read-only) and files each one through the SAME function the
 * live poller uses (resolveMedicalFormGuest), told that it is history:
 *
 *   - a form BEFORE 1 Aug 2026 — judged on the older of its date and its arrival —
 *     becomes a health record on the guest (created if new), and NO lead;
 *   - a form from 1 Aug 2026 on also gets a lead where its person has none, but in
 *     history mode: no doctor-review task, and no existing lead is moved or
 *     handed over;
 *   - the email is stored as a message on the guest so it shows in their Email
 *     tab. Nothing is ever sent — no welcome email, no auto-reply.
 *
 * Forms whose person shares a phone with another guest, or whose record already
 * sits on someone else's card, are NOT handled here — those need the repair in
 * scripts/split-shared-phone-guests.ts, which moves records between guests.
 *
 * DRY RUN BY DEFAULT: prints what it would do and writes nothing.
 *
 *   npx tsx scripts/import-form-emails.ts                      # report
 *   npx tsx scripts/import-form-emails.ts --apply              # do it
 *   npx tsx scripts/import-form-emails.ts --apply --limit 20   # first 20 only, oldest first
 *   npx tsx scripts/import-form-emails.ts --since 2026-08-01   # only forms from this date on
 *   npx tsx scripts/import-form-emails.ts --stage lost --apply # stage for the leads it opens
 *                                                              # (default: doctor_consultation, as live)
 *   npx tsx scripts/import-form-emails.ts --tag backfill       # tag every lead it opens
 *   npx tsx scripts/import-form-emails.ts --unassigned         # leave every lead it opens with no owner
 *   npx tsx scripts/import-form-emails.ts --no-messages        # health records / leads only
 *
 * Safe to re-run: records are keyed by the email's Message-ID, messages by theirs,
 * and a guest who already has a lead is never given a second.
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
  const withMessages = !process.argv.includes("--no-messages");
  const limit = arg("--limit") ? Number(arg("--limit")) : Infinity;
  const since = arg("--since") ? new Date(arg("--since")!) : undefined;
  const stage = arg("--stage");
  const tag = arg("--tag");
  const unassigned = process.argv.includes("--unassigned");

  const { prisma } = await import("../src/lib/prisma");
  const { readFormEmails } = await import("../src/lib/form-mailbox");
  const { auditForms } = await import("../src/lib/form-audit");
  const { effectiveFormDate, formBecomesLead } = await import("../src/lib/form-cutoff");
  const { resolveMedicalFormGuest } = await import("../src/lib/inbound-mail");
  const { getMailbox } = await import("../src/lib/mailboxes");
  const { EnquiryStage } = await import("@prisma/client");
  const { addCustomTag } = await import("../src/lib/tags-service");

  if (stage && !(stage in EnquiryStage)) throw new Error(`--stage must be one of: ${Object.keys(EnquiryStage).join(", ")}`);

  try {
    const host = new URL(process.env.DATABASE_URL ?? "").host;
    console.log(`\n${apply ? "APPLYING to" : "DRY RUN against"} database ${host}\n`);
  } catch {
    console.log(`\n${apply ? "APPLYING" : "DRY RUN"}\n`);
  }

  console.log("Reading the mailbox (read-only)…");
  const emails = await readFormEmails({ folders: ["INBOX"], since, onProgress: (m) => console.log("  " + m) });
  const rows = await auditForms(emails);
  const rowByMsg = new Map(rows.filter((r) => r.messageId).map((r) => [r.messageId!, r]));

  type Plan = { email: (typeof emails)[number]; record: boolean; lead: boolean; message: boolean; skipped?: string };
  const plans: Plan[] = [];
  const stored = new Set(
    (await prisma.message.findMany({
      where: { messageId: { in: rows.map((r) => r.messageId).filter((x): x is string => !!x) } },
      select: { messageId: true },
    })).map((m) => m.messageId),
  );

  for (const email of emails.filter((e) => e.submission && e.messageId)) {
    const row = rowByMsg.get(email.messageId!);
    if (!row) continue;
    const needsRecord = row.issues.includes("not-ingested") || row.issues.includes("stored-without-record");
    const needsLead = row.wantsLead && (needsRecord || row.issues.includes("no-lead"));
    const needsMessage = withMessages && !stored.has(email.messageId!);
    const blocked =
      row.issues.includes("shares-phone-no-own-card") || row.issues.includes("record-on-wrong-card")
        ? "shares a phone / record on another card — use split-shared-phone-guests.ts"
        : undefined;
    // A form that shares a phone is only blocked when it has to MOVE something; a brand-new
    // one is simply filed by the live logic, which already opens its own card.
    const skipped = blocked && !needsRecord ? blocked : undefined;
    if (!needsRecord && !needsLead && !needsMessage) continue;
    plans.push({ email, record: needsRecord, lead: needsLead, message: needsMessage, skipped });
  }
  plans.sort(
    (a, b) =>
      (effectiveFormDate(a.email.headerDate, a.email.arrivedAt)?.getTime() ?? 0) -
      (effectiveFormDate(b.email.headerDate, b.email.arrivedAt)?.getTime() ?? 0),
  );

  const todo = plans.filter((p) => !p.skipped);
  const skipped = plans.filter((p) => p.skipped);
  console.log(`\nPlan`);
  console.log(`  health records to write : ${todo.filter((p) => p.record).length}`);
  console.log(`  leads to open           : ${todo.filter((p) => p.lead).length}`);
  console.log(`  emails to store         : ${todo.filter((p) => p.message).length}`);
  console.log(`  left for the split tool : ${skipped.length}`);
  if (limit !== Infinity) console.log(`  (limited to the first ${limit} below)`);

  if (!apply) {
    console.log("\nFirst few:");
    for (const p of todo.slice(0, 8)) {
      const eff = effectiveFormDate(p.email.headerDate, p.email.arrivedAt)?.toISOString().slice(0, 10);
      console.log(`  ${eff}  ${p.email.submission!.contact.fullName}  ${[p.record && "record", p.lead && "LEAD", p.message && "email"].filter(Boolean).join("+")}`);
    }
    console.log("\nNothing written. Re-run with --apply.\n");
    await prisma.$disconnect();
    return;
  }

  let done = 0, failed = 0, leads = 0, records = 0, msgs = 0;
  for (const p of todo.slice(0, limit)) {
    const { email } = p;
    const sub = email.submission!;
    const wantLead = formBecomesLead(email.headerDate, email.arrivedAt);
    try {
      let guestId: string | undefined;
      let enquiryId: string | undefined;
      if (p.record || p.lead) {
        const r = await resolveMedicalFormGuest(sub, email.messageId, { openLead: wantLead, historical: true, formDate: email.headerDate ?? email.arrivedAt ?? undefined });
        if (r.needsReview) throw new Error("the lead could not be opened (flagged for review)");
        guestId = r.guestId;
        enquiryId = r.enquiryId;
        // resolveMedicalFormGuest logs a failed health-record write and carries on (the live
        // path would rather file the lead than lose the email). For an import that would mean
        // reporting records that were never written, so check the row is really there.
        const written = await prisma.healthProfile.findUnique({ where: { sourceMessageId: email.messageId! }, select: { id: true } });
        if (!written) throw new Error("the health record was not written (see the error logged above)");
        if (p.record) records++;
        if (r.openedLead && r.enquiryId) {
          leads++;
          // The lead is as old as the form, not as new as this script.
          const eff = effectiveFormDate(email.headerDate, email.arrivedAt) ?? new Date();
          await prisma.enquiry.update({ where: { id: r.enquiryId }, data: { createdAt: eff, lastActivityAt: eff } });
          if (unassigned) {
            // Intake auto-assigns (or queues the lead for the next shift). Undo both, and the
            // "assigned to X" line it wrote, so the card reads as never having had an owner.
            await prisma.enquiry.update({ where: { id: r.enquiryId }, data: { assignedToSub: null, assignedToName: null } });
            await prisma.heldAssignment.deleteMany({ where: { enquiryId: r.enquiryId } });
            await prisma.activity.deleteMany({ where: { enquiryId: r.enquiryId, actionType: "assign", actorRole: "system" } });
          }
          if (tag) await addCustomTag(r.enquiryId, tag, "script:import-form-emails");
          if (stage) {
            await prisma.enquiry.update({ where: { id: r.enquiryId }, data: { stage: stage as never } });
            await prisma.activity.create({
              data: {
                enquiryId: r.enquiryId,
                guestId: r.guestId,
                actorSub: "script:import-form-emails",
                actorRole: "system",
                actorName: "Form import",
                actionType: "stage_change",
                metadata: { from: "doctor_consultation", to: stage },
              },
            });
          }
        }
      }
      if (p.message) {
        if (!guestId) {
          const hp = await prisma.healthProfile.findUnique({ where: { sourceMessageId: email.messageId! }, select: { guestId: true } });
          guestId = hp?.guestId;
        }
        if (guestId) {
          await prisma.message.create({
            data: {
              guestId,
              enquiryId: enquiryId ?? null,
              mailboxId: email.mailboxId,
              channel: "email",
              direction: "inbound",
              subject: email.subject,
              body: email.text || "(no text content)",
              fromEmail: email.fromEmail,
              toEmail: getMailbox(email.mailboxId as "sales" | "doctor")?.address ?? null,
              messageId: email.messageId,
              inReplyTo: email.inReplyTo,
              references: email.references,
              status: "received",
              needsReview: false,
              createdAt: email.arrivedAt ?? email.headerDate ?? new Date(),
            },
          });
          msgs++;
        }
      }
      done++;
    } catch (err) {
      failed++;
      console.error(`  FAILED ${email.submission!.contact.fullName} (${email.messageId}): ${err instanceof Error ? err.message : String(err)}`);
    }
    if (done % 50 === 0 && done) console.log(`  …${done} done`);
  }

  console.log(`\nDone: ${done} forms processed (${records} records, ${leads} leads opened, ${msgs} emails stored), ${failed} failed.\n`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
