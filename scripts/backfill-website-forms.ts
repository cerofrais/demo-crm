/**
 * =============================================================================
 * Record which website form each existing website lead came from.
 *
 *   npx tsx scripts/backfill-website-forms.ts            # dry run, changes nothing
 *   npx tsx scripts/backfill-website-forms.ts --apply    # write
 *
 * New submissions record it as they arrive (see lib/website-forms.ts). For the
 * leads already there, it is read from the subject of the first email on the
 * lead — the notification that opened it. A website lead whose first email is
 * something else, or that has none, is left as plain "Website".
 *
 * Also tags a lead "also-<form>" for each other form on its thread, as a second
 * submission now does. Deleted leads are included, so the archive reads the
 * same way. Running it twice changes nothing the second time.
 * =============================================================================
 */
import { prisma } from "../src/lib/prisma";
import { alsoFormTag, mergeLeadTags } from "../src/lib/lead-tags";
import { websiteFormFromSubject, websiteFormName } from "../src/lib/website-forms";

const APPLY = process.argv.includes("--apply");

async function main() {
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");

  const inboundEmail = { channel: "email", direction: "inbound" } as const;
  const leads = await prisma.enquiry.findMany({
    where: { OR: [{ source: "website_form" }, { messages: { some: inboundEmail } }] },
    include: {
      guest: true,
      messages: { where: inboundEmail, orderBy: { createdAt: "asc" }, select: { subject: true } },
    },
  });

  const opened = new Map<string, number>();
  const also = new Map<string, number>();
  let unnamed = 0;
  let changed = 0;

  for (const lead of leads) {
    const forms = lead.messages.map((m) => websiteFormFromSubject(m.subject));
    const websiteForm =
      lead.websiteForm ?? (lead.source === "website_form" ? (forms[0] ?? null) : null);
    if (lead.source === "website_form" && !websiteForm) unnamed++;

    const others = [...new Set(forms.filter((f): f is string => !!f && f !== websiteForm))];
    const alsoTags = others.map(alsoFormTag).filter((t) => !lead.tags.includes(t));
    const naming = websiteForm !== lead.websiteForm;
    if (!naming && !alsoTags.length) continue;

    changed++;
    if (naming) opened.set(websiteForm!, (opened.get(websiteForm!) ?? 0) + 1);
    for (const t of alsoTags) also.set(t, (also.get(t) ?? 0) + 1);

    if (APPLY) {
      const tags = mergeLeadTags([...lead.tags, ...alsoTags], lead.guest, { ...lead, websiteForm });
      // updatedAt is written back: this corrects a record, nobody worked the lead.
      await prisma.enquiry.update({
        where: { id: lead.id },
        data: { websiteForm, tags, updatedAt: lead.updatedAt },
      });
    }
  }

  const list = (m: Map<string, number>, name: (k: string) => string) =>
    [...m].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(`  ${String(n).padStart(4)}  ${name(k)}`));
  console.log("Website leads by the form that opened them:");
  list(opened, websiteFormName);
  console.log(`\nWebsite leads left as plain "Website": ${unnamed}`);
  console.log("\nTags for a further form sent by the same guest:");
  list(also, (t) => t);
  console.log(`\nLeads ${APPLY ? "updated" : "that would change"}: ${changed}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
