/**
 * Open a lead for guests who sent a Pre-Booking medical screening form but
 * have no enquiry at all.
 *
 * Until the fix that accompanies this script, a form from a guest already on
 * file (an imported or past guest with no enquiry) attached the health record
 * and stopped: no card was ever created, so the guest never reached the board.
 * Going forward every form opens a lead; this covers the ones that did not.
 *
 * Built by createFormLead and moveToDoctorConsultation — the same functions the
 * live path now uses — from the form email already stored on the guest, then the
 * email is linked to the new lead so it shows in its timeline. Only guests with
 * NO enquiry of any kind are touched: one whose lead was later lost and deleted
 * is a different story and is left alone.
 *
 *   npx tsx scripts/backfill-screening-form-leads.ts                    # report
 *   npx tsx scripts/backfill-screening-form-leads.ts --apply            # create them
 *   npx tsx scripts/backfill-screening-form-leads.ts --since 2026-11-01 # how far back (default: 7 days)
 *   npx tsx scripts/backfill-screening-form-leads.ts --all              # every form, however old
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
  const all = process.argv.includes("--all");
  const since = all ? null : new Date(arg("--since") ?? Date.now() - 7 * 86_400_000);
  const { prisma } = await import("../src/lib/prisma");
  const { createFormLead, moveToDoctorConsultation } = await import("../src/lib/inbound-mail");
  const { parseMedicalScreeningForm } = await import("../src/lib/medical-form-parser");

  const guests = await prisma.guest.findMany({
    where: {
      deletedAt: null,
      phone: { not: null },
      enquiries: { none: {} },
      messages: {
        some: {
          channel: "email",
          direction: "inbound",
          subject: { contains: "Medical Screening Form", mode: "insensitive" },
          ...(since ? { createdAt: { gte: since } } : {}),
        },
      },
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      messages: {
        where: { channel: "email", direction: "inbound", subject: { contains: "Medical Screening Form", mode: "insensitive" } },
        orderBy: { createdAt: "desc" },
        select: { id: true, body: true, createdAt: true },
      },
    },
  });

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}: ${guests.length} guest(s) with a screening form and no lead${since ? ` (forms since ${since.toISOString().slice(0, 10)})` : ""}\n`);
  let made = 0;
  for (const g of guests) {
    const latest = g.messages[0];
    const submission = parseMedicalScreeningForm(latest.body);
    const label = `${(g.fullName ?? "—").padEnd(26)} ${String(g.phone).padEnd(15)} form ${latest.createdAt.toISOString().slice(0, 10)}`;
    if (!submission) {
      console.log(`  SKIP  ${label}  (the stored email no longer parses as a form)`);
      continue;
    }
    const formName = submission.contact.fullName;
    console.log(`  ${apply ? "OPEN" : "PLAN"}  ${label}  form names: ${formName}`);
    if (!apply) continue;

    const { result } = await createFormLead(submission.contact, g.phone!, g.fullName ?? undefined);
    await moveToDoctorConsultation(
      { id: result.enquiry.id, stage: result.enquiry.stage, deletedAt: null },
      g.id,
      g.fullName ?? formName,
    );
    // The form emails belong to the lead now, as they would have from the start.
    await prisma.message.updateMany({
      where: { id: { in: g.messages.map((m) => m.id) }, enquiryId: null },
      data: { enquiryId: result.enquiry.id },
    });
    made++;
  }
  console.log(`\n${apply ? `${made} lead(s) opened.` : `Would open ${guests.length}. Re-run with --apply.`}\n`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
