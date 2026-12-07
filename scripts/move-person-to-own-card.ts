/**
 * Give ONE person on a guest's card a card (and lead) of their own, even though
 * nobody else is left on it to split them from.
 *
 * split-shared-phone-guests.ts only acts on a card holding two or more people's
 * forms, and it leaves the person it keeps with whatever lead the card has. When
 * that card's own lead was deleted (a Lost lead swept by the auto-delete job),
 * the person who stayed on it is left with no lead anywhere — Sham Sunder, whose
 * form sat on a guest called "Pranav". This does for that person what the split
 * does for the one it moves: a guest of their own carrying neither the phone nor
 * the email, a lead in Doctor Consultation (no doctor task — it is history), and
 * their form records and email moved across, with any clinical form (and its
 * attached files) that names them and not the card. Other clinical forms stay
 * and are listed, for a person to check.
 *
 * Optionally links the new lead with a partner's lead (a couple) so the two sit
 * together, owned by the partner's owner.
 *
 *   npx tsx scripts/move-person-to-own-card.ts --guest <id> --person "Sham sunder"
 *   npx tsx scripts/move-person-to-own-card.ts --guest <id> --person "Sham sunder" --link-with <enquiryId> --apply
 *
 * DRY RUN BY DEFAULT.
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

function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => {
    if (a === name && process.argv[i + 1]) out.push(process.argv[i + 1]);
  });
  return out;
}

async function main() {
  loadEnv();
  const apply = process.argv.includes("--apply");
  const guestId = args("--guest")[0];
  const person = args("--person")[0];
  const linkWith = args("--link-with")[0];
  if (!guestId || !person) throw new Error('needs --guest <id> and --person "<name on the form>"');

  const { prisma } = await import("../src/lib/prisma");
  const { samePerson } = await import("../src/lib/shared-contact");
  const { parseFormEmail } = await import("../src/lib/medical-form-parser");
  const { formBecomesLead } = await import("../src/lib/form-cutoff");
  const { openLeadForSharedContact, openLeadForKnownGuest } = await import("../src/lib/inbound-mail");
  const { linkLeads } = await import("../src/lib/lead-links-service");
  const { clinicalFormsOnCard, formNamesLeaver, moveClinicalForms } = await import("../src/lib/clinical-forms/ownership");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);

  const g = await prisma.guest.findUnique({
    where: { id: guestId },
    select: {
      id: true,
      fullName: true,
      phone: true,
      enquiries: { where: { deletedAt: null }, select: { id: true, stage: true } },
      healthProfiles: { orderBy: { createdAt: "asc" }, select: { id: true, subjectName: true, sourceMessageId: true, createdAt: true } },
    },
  });
  if (!g || !g.phone) throw new Error("guest not found, or has no phone");
  const records = g.healthProfiles.filter((h) => h.subjectName && samePerson(h.subjectName, person));
  if (!records.length) throw new Error(`no health record on "${g.fullName}" is about "${person}"`);

  console.log(`Guest ${g.id}  "${g.fullName}"  ${g.phone}  (${g.enquiries.length} live lead(s))`);
  console.log(`  person   : ${records[0].subjectName} (${records.length} record${records.length === 1 ? "" : "s"})`);

  const firstMsgId = records.find((r) => r.sourceMessageId)?.sourceMessageId ?? null;
  const msg = firstMsgId
    ? await prisma.message.findUnique({ where: { messageId: firstMsgId }, select: { subject: true, body: true, createdAt: true } })
    : null;
  const submission = msg ? parseFormEmail(msg.subject, msg.body) : null;
  const wantLead = formBecomesLead(null, msg?.createdAt ?? records[0].createdAt);
  console.log(`  becomes  : a NEW guest, ${wantLead ? "with a LEAD" : "no lead (form before the cutoff)"}${submission ? "" : "  [form email not found — only the name is known]"}`);
  if (linkWith) console.log(`  links to : lead ${linkWith}`);
  const forms = await clinicalFormsOnCard(prisma, g.id);
  const theirForms = forms.filter((x) => formNamesLeaver(x.writtenName, records[0].subjectName!, g.fullName));
  for (const x of forms) {
    const verdict = theirForms.includes(x) ? "moves (names them)" : "STAYS — check whose it is";
    console.log(`  clinical : ${x.id} (${x.formType}, ${x.formDate}, ${x.source}) ${verdict}`);
  }
  if (!apply) {
    console.log("\nRe-run with --apply to do it.\n");
    await prisma.$disconnect();
    return;
  }

  const contact = submission?.contact ?? {
    fullName: records[0].subjectName!,
    phone: g.phone,
    email: null,
    city: null,
    gender: null,
    dateOfBirth: null,
    fatherSpouseName: null,
    heardAboutUs: null,
    consultationPreference: null,
  };
  const opened = await openLeadForSharedContact({ id: g.id, fullName: g.fullName }, contact, g.phone, { openLead: wantLead, historical: true });
  let enquiryId = opened.enquiryId;
  if (wantLead && !enquiryId) {
    enquiryId = (await openLeadForKnownGuest({ id: opened.guestId, fullName: records[0].subjectName!, phone: null }, contact, { historical: true })).enquiryId;
  }
  if (enquiryId && msg) await prisma.enquiry.update({ where: { id: enquiryId }, data: { createdAt: msg.createdAt } });

  const moved = await prisma.healthProfile.updateMany({ where: { id: { in: records.map((r) => r.id) } }, data: { guestId: opened.guestId } });
  const ids = records.map((r) => r.sourceMessageId).filter((x): x is string => !!x);
  const msgs = await prisma.message.updateMany({
    where: { messageId: { in: ids }, guestId: g.id },
    data: { guestId: opened.guestId, enquiryId: enquiryId ?? null },
  });
  const formCount = await moveClinicalForms(prisma, theirForms.map((x) => x.id), opened.guestId);
  console.log(`  done     : ${moved.count} record(s), ${formCount} clinical form(s) and ${msgs.count} email(s) moved to ${opened.guestId}${enquiryId ? `, lead ${enquiryId}` : ""}`);

  if (linkWith && enquiryId) {
    const partner = await prisma.enquiry.findUnique({ where: { id: linkWith }, select: { assignedToSub: true } });
    await linkLeads({
      enquiryId,
      withIds: [linkWith],
      assignToSub: partner?.assignedToSub ?? null,
      actor: { sub: "script:move-person-to-own-card", name: "Form import", role: "system" },
    });
    console.log(`  linked   : ${enquiryId} with ${linkWith}`);
  }
  console.log("");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
