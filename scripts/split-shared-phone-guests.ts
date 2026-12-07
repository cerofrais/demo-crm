/**
 * Give every person who filled in a screening form on a SHARED phone a guest
 * record (and, where it is due, a lead) of their own — and move their health
 * record and form email onto it.
 *
 * Until recently a screening form was matched to a guest by phone alone, so two
 * people on one number landed on one card: Aruna Elimineti's and Srinath
 * Lingamdinne's forms both sit on Aruna's. The live path now opens a card per
 * person (see resolveMedicalFormGuest); this repairs the ones filed before that.
 *
 * It looks at what is ALREADY in the database: a guest whose stored health
 * records name more than one person. The guest's own name (or, failing that, the
 * earliest form) decides who stays; every other person is split off:
 *   - to the household member already opened for them, if there is one
 *     (customFields.sharedContactOf), else to a new guest made by the same
 *     function the live path uses, carrying neither the phone nor the email
 *     (both stay with the owner — they are unique);
 *   - with a LEAD only if their form is from 1 Aug 2026 on (older of the form's
 *     arrival date and ... see form-cutoff.ts) — earlier forms get the guest
 *     record alone — and without a doctor-review task, since it is history;
 *   - the owner's lead is never touched;
 *   - a clinical form moves (with its attached files) only when the name written
 *     on it is the leaving person's and not the stayer's. Every other one stays
 *     and is listed, for a person to check.
 *
 * DRY RUN BY DEFAULT.
 *
 *   npx tsx scripts/split-shared-phone-guests.ts                       # list every proposed split
 *   npx tsx scripts/split-shared-phone-guests.ts --guest <id>          # just one guest's
 *   npx tsx scripts/split-shared-phone-guests.ts --guest <id> --apply  # do it
 *   npx tsx scripts/split-shared-phone-guests.ts --all --apply         # every proposed split
 *
 * Srinath Lingamdinne, on guest 4564e72a-4165-46d8-a4df-3be6ae1449ac:
 *   npx tsx scripts/split-shared-phone-guests.ts --guest 4564e72a-4165-46d8-a4df-3be6ae1449ac --apply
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
  const all = process.argv.includes("--all");
  const only = args("--guest");
  if (apply && !all && !only.length) throw new Error("--apply needs --guest <id> (repeatable) or --all");

  const { prisma } = await import("../src/lib/prisma");
  const { samePerson } = await import("../src/lib/shared-contact");
  const { parseFormEmail } = await import("../src/lib/medical-form-parser");
  const { formBecomesLead } = await import("../src/lib/form-cutoff");
  const { openLeadForSharedContact, openLeadForKnownGuest } = await import("../src/lib/inbound-mail");
  const { clinicalFormsOnCard, formNamesLeaver, moveClinicalForms } = await import("../src/lib/clinical-forms/ownership");

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);

  const guests = await prisma.guest.findMany({
    where: {
      deletedAt: null,
      phone: { not: null },
      ...(only.length ? { id: { in: only } } : {}),
      healthProfiles: { some: {} },
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      healthProfiles: {
        orderBy: { createdAt: "asc" },
        select: { id: true, subjectName: true, sourceMessageId: true, createdAt: true },
      },
    },
  });

  let proposals = 0;
  for (const g of guests) {
    const named = g.healthProfiles.filter((h) => h.subjectName?.trim());
    if (named.length < 2) continue;

    // Cluster the records by person.
    const clusters: { name: string; records: typeof named }[] = [];
    for (const h of named) {
      const c = clusters.find((x) => samePerson(x.name, h.subjectName!));
      if (c) c.records.push(h);
      else clusters.push({ name: h.subjectName!, records: [h] });
    }
    if (clusters.length < 2) continue;

    // Who stays: the cluster that matches the guest's own name, else the earliest form.
    const keep = clusters.find((c) => samePerson(c.name, g.fullName)) ?? clusters[0];
    const leaving = clusters.filter((c) => c !== keep);
    proposals++;

    console.log(`Guest ${g.id}  "${g.fullName}"  ${g.phone}`);
    console.log(`  stays    : ${keep.name} (${keep.records.length} record${keep.records.length === 1 ? "" : "s"})`);

    const household = await prisma.guest.findMany({
      where: { deletedAt: null, customFields: { path: ["sharedContactOf"], equals: g.id } },
      select: { id: true, fullName: true, enquiries: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
    });

    let formsStaying = await clinicalFormsOnCard(prisma, g.id);

    for (const c of leaving) {
      const theirForms = formsStaying.filter((x) => formNamesLeaver(x.writtenName, c.name, keep.name));
      formsStaying = formsStaying.filter((x) => !theirForms.includes(x));
      const kin = household.find((k) => samePerson(k.fullName, c.name));
      const firstMsgId = c.records.find((r) => r.sourceMessageId)?.sourceMessageId ?? null;
      const msg = firstMsgId ? await prisma.message.findUnique({ where: { messageId: firstMsgId }, select: { id: true, subject: true, body: true, createdAt: true } }) : null;
      const submission = msg ? parseFormEmail(msg.subject, msg.body) : null;
      const wantLead = formBecomesLead(null, msg?.createdAt ?? c.records[0].createdAt);
      console.log(
        `  moves    : ${c.name} (${c.records.length} record${c.records.length === 1 ? "" : "s"}) -> ${kin ? `existing household guest ${kin.id}` : "a NEW guest"}` +
          `, ${wantLead ? (kin?.enquiries.length ? "lead already there" : "with a LEAD") : "no lead (form before the cutoff)"}` +
          (submission ? "" : "  [form email not found or unreadable — only the name is known]"),
      );
      for (const x of theirForms) console.log(`               + clinical form ${x.id} (${x.formType}, ${x.formDate}) names them`);
      if (!apply) continue;

      const contact = submission?.contact ?? {
        fullName: c.name,
        phone: g.phone,
        email: null,
        city: null,
        gender: null,
        dateOfBirth: null,
        fatherSpouseName: null,
        heardAboutUs: null,
        consultationPreference: null,
      };
      let targetId: string;
      let targetEnquiryId: string | undefined = kin?.enquiries[0]?.id;
      if (kin) {
        targetId = kin.id;
      } else {
        const opened = await openLeadForSharedContact({ id: g.id, fullName: g.fullName }, contact, g.phone!, { openLead: wantLead, historical: true });
        targetId = opened.guestId;
        targetEnquiryId = opened.enquiryId;
      }
      if (wantLead && !targetEnquiryId) {
        const opened = await openLeadForKnownGuest({ id: targetId, fullName: c.name, phone: null }, contact, { historical: true });
        targetEnquiryId = opened.enquiryId;
      }
      if (targetEnquiryId && msg) {
        const eff = msg.createdAt;
        await prisma.enquiry.update({ where: { id: targetEnquiryId }, data: { createdAt: eff } });
      }
      const moved = await prisma.healthProfile.updateMany({ where: { id: { in: c.records.map((r) => r.id) } }, data: { guestId: targetId } });
      const ids = c.records.map((r) => r.sourceMessageId).filter((x): x is string => !!x);
      const msgs = await prisma.message.updateMany({
        where: { messageId: { in: ids }, guestId: g.id },
        data: { guestId: targetId, enquiryId: targetEnquiryId ?? null },
      });
      const formCount = await moveClinicalForms(prisma, theirForms.map((x) => x.id), targetId);
      console.log(`    done: ${moved.count} record(s), ${formCount} clinical form(s) and ${msgs.count} email(s) moved to ${targetId}${targetEnquiryId ? `, lead ${targetEnquiryId}` : ""}`);
    }
    for (const x of formsStaying) {
      console.log(`  CHECK    : clinical form ${x.id} (${x.formType}, ${x.formDate}, ${x.source}) stays on this card — confirm it is ${keep.name}'s`);
    }
    console.log("");
  }

  console.log(proposals ? `${proposals} guest(s) with more than one person on the card.` : "No guest has more than one person's forms on the card.");
  if (!apply && proposals) console.log("Re-run with --guest <id> --apply (or --all --apply).");
  console.log("");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
