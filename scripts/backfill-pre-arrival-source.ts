/**
 * =============================================================================
 * Move leads that a pre-arrival form opened from source "email" to
 * "pre_arrival".
 *
 *   npx tsx scripts/backfill-pre-arrival-source.ts            # dry run
 *   npx tsx scripts/backfill-pre-arrival-source.ts --apply    # write
 *
 * New ones are created that way (lib/inbound-mail.ts). wasOpenedByForm says
 * which of the old ones count. A lead that came in another way and sent the
 * form later keeps its source. Deleted leads are included, so the archive
 * reads the same way. Running it twice changes nothing the second time.
 * =============================================================================
 */
import { prisma } from "../src/lib/prisma";
import { mergeLeadTags } from "../src/lib/lead-tags";
import { wasOpenedByForm } from "../src/lib/medical-form-parser";

const APPLY = process.argv.includes("--apply");

async function main() {
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");

  const leads = await prisma.enquiry.findMany({
    where: { source: "email" },
    include: {
      guest: true,
      messages: {
        where: { channel: "email", direction: "inbound" },
        orderBy: { createdAt: "asc" },
        take: 1,
        select: { subject: true, body: true },
      },
      activities: { where: { actionType: "created" }, select: { metadata: true } },
    },
  });

  const moved = { live: 0, deleted: 0, byNotesOnly: 0 };
  let kept = 0;

  for (const lead of leads) {
    // A lead a staff member typed in is what they said it was.
    const typed = lead.activities.some((a) => (a.metadata as { manual?: boolean } | null)?.manual === true);
    const first = lead.messages[0] ?? null;
    if (typed || !wasOpenedByForm(first, lead.intakeNotes)) {
      kept++;
      continue;
    }
    moved[lead.deletedAt ? "deleted" : "live"]++;
    if (!first) moved.byNotesOnly++;

    if (APPLY) {
      const tags = mergeLeadTags(lead.tags, lead.guest, { ...lead, source: "pre_arrival" });
      // updatedAt is written back: this corrects a record, nobody worked the lead.
      await prisma.enquiry.update({
        where: { id: lead.id },
        data: { source: "pre_arrival", tags, updatedAt: lead.updatedAt },
      });
    }
  }

  console.log(`${APPLY ? "Moved" : "Would move"} to Pre-arrival: ${moved.live} live, ${moved.deleted} deleted`);
  console.log(`  of which recognised by their notes (no email on the lead): ${moved.byNotesOnly}`);
  console.log(`Staying Email: ${kept}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
