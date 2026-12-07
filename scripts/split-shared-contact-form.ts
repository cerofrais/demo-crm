/**
 * Repair a screening form that was filed on the wrong person's card.
 *
 * Two people shared one phone and email (a father and daughter); the second
 * form landed on the first person's lead. The live path now opens a card of its
 * own for a form like that (see openLeadForSharedContact); this moves one that
 * was filed before.
 *
 * It re-reads the stored form email, then, using the same function the live path
 * uses:
 *   1. opens a guest + Doctor Consultation lead for the person the form names —
 *      with neither the phone nor the email, which stay with the owner;
 *   2. moves that person's health record and the form email onto the new card,
 *      with any clinical form (and its attached files) that names them and not
 *      the owner — the rest are listed, for a person to check;
 *   3. with --move-owner-to-doctor, also pulls the OWNER's lead to Doctor
 *      Consultation. moveToDoctorConsultation deliberately refuses to drag a
 *      booked lead backwards, so this does it by hand: a stage_change entry and
 *      the doctor-review task, exactly as a manual drag would. The old stage is
 *      in that entry's metadata, so it can be put back.
 *
 *   npx tsx scripts/split-shared-contact-form.ts --owner <guestId> --message <messageId>
 *   npx tsx scripts/split-shared-contact-form.ts --owner <guestId> --message <messageId> --move-owner-to-doctor --apply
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
  const moveOwner = process.argv.includes("--move-owner-to-doctor");
  const ownerId = arg("--owner");
  const messageId = arg("--message");
  if (!ownerId || !messageId) throw new Error("--owner <guestId> and --message <messageId> are required");

  const { prisma } = await import("../src/lib/prisma");
  const { openLeadForSharedContact } = await import("../src/lib/inbound-mail");
  const { parseMedicalScreeningForm } = await import("../src/lib/medical-form-parser");
  const { samePerson } = await import("../src/lib/shared-contact");
  const { createDoctorReviewTask } = await import("../src/lib/tasks");
  const { syncEnquiryTags } = await import("../src/lib/tags-service");
  const { clinicalFormsOnCard, formNamesLeaver, moveClinicalForms } = await import("../src/lib/clinical-forms/ownership");

  const owner = await prisma.guest.findUniqueOrThrow({
    where: { id: ownerId },
    select: {
      id: true,
      fullName: true,
      phone: true,
      enquiries: { where: { deletedAt: null }, orderBy: { lastActivityAt: "desc" }, take: 1, select: { id: true, stage: true } },
    },
  });
  const msg = await prisma.message.findUniqueOrThrow({
    where: { id: messageId },
    select: { id: true, body: true, guestId: true, enquiryId: true, createdAt: true },
  });
  if (msg.guestId !== owner.id) throw new Error("that email is not on the owner's card");

  const submission = parseMedicalScreeningForm(msg.body);
  if (!submission) throw new Error("the stored email no longer parses as a screening form");
  const { contact } = submission;
  if (samePerson(owner.fullName, contact.fullName)) {
    throw new Error(`the form names "${contact.fullName}", who is the same person as "${owner.fullName}" — nothing to split`);
  }
  const phone = contact.phone ?? owner.phone;
  if (!phone) throw new Error("no phone on the form or the owner");

  const profiles = await prisma.healthProfile.findMany({
    where: { guestId: owner.id, subjectName: { equals: contact.fullName, mode: "insensitive" } },
    select: { id: true, subjectName: true, createdAt: true },
  });
  const ownerLead = owner.enquiries[0];

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);
  console.log(`  owner of the phone : ${owner.fullName} (${owner.id}), lead ${ownerLead?.id ?? "none"} at ${ownerLead?.stage ?? "—"}`);
  console.log(`  form is for        : ${contact.fullName}, ${contact.gender ?? "?"}, born ${contact.dateOfBirth ?? "?"}`);
  console.log(`  email to move      : ${msg.id} (${msg.createdAt.toISOString()})`);
  console.log(`  health record(s)   : ${profiles.length} found for "${contact.fullName}" on the owner's card`);
  const forms = await clinicalFormsOnCard(prisma, owner.id);
  const theirForms = forms.filter((x) => formNamesLeaver(x.writtenName, contact.fullName, owner.fullName));
  for (const x of forms) {
    const verdict = theirForms.includes(x) ? "moves (names them)" : "STAYS — check whose it is";
    console.log(`  clinical form      : ${x.id} (${x.formType}, ${x.formDate}, ${x.source}) ${verdict}`);
  }
  console.log(`  owner's lead       : ${moveOwner ? `will move ${ownerLead?.stage} -> doctor_consultation` : "left where it is"}\n`);
  if (!apply) {
    console.log("Re-run with --apply.\n");
    await prisma.$disconnect();
    return;
  }

  const split = await openLeadForSharedContact({ id: owner.id, fullName: owner.fullName }, contact, phone);
  console.log(`  opened guest ${split.guestId}, lead ${split.enquiryId}`);

  const moved = await prisma.healthProfile.updateMany({
    where: { id: { in: profiles.map((p) => p.id) } },
    data: { guestId: split.guestId },
  });
  await prisma.message.update({ where: { id: msg.id }, data: { guestId: split.guestId, enquiryId: split.enquiryId } });
  const formCount = await moveClinicalForms(prisma, theirForms.map((x) => x.id), split.guestId);
  console.log(`  moved ${moved.count} health record(s), ${formCount} clinical form(s) and the form email`);

  if (moveOwner && ownerLead && ownerLead.stage !== "doctor_consultation") {
    await prisma.enquiry.update({
      where: { id: ownerLead.id },
      data: { stage: "doctor_consultation", lastActivityAt: new Date() },
    });
    await prisma.activity.create({
      data: {
        enquiryId: ownerLead.id,
        guestId: owner.id,
        actorSub: "script:split-shared-contact-form",
        actorRole: "system",
        actorName: "Medical screening form",
        actionType: "stage_change",
        metadata: { from: ownerLead.stage, to: "doctor_consultation" },
      },
    });
    await createDoctorReviewTask(ownerLead.id, owner.fullName, "script:split-shared-contact-form");
    await syncEnquiryTags(ownerLead.id);
    console.log(`  moved ${owner.fullName}'s lead ${ownerLead.stage} -> doctor_consultation`);
  }
  console.log("\nDone.\n");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
