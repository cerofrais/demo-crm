/**
 * =============================================================================
 * Mark what came from the complimentary doctor consultation form: its health
 * records, and the leads it opened.
 *
 *   npx tsx scripts/backfill-complimentary.ts            # dry run
 *   npx tsx scripts/backfill-complimentary.ts --apply    # write
 *
 * A record is read from the email it was made from. A lead moves from
 * "pre_arrival" or "email" to "complimentary" when the form opened it
 * (wasOpenedByConsultationForm); one that came in another way and sent the
 * form later keeps its source, and is only counted here. Duplicate flags are
 * recomputed for the people whose records move, since a consultation form and
 * a screening form are not two copies of one. Deleted leads are included.
 * Running it twice changes nothing the second time.
 * =============================================================================
 */
import { prisma } from "../src/lib/prisma";
import { subjectKey } from "../src/lib/health-ingest";
import { mergeLeadTags } from "../src/lib/lead-tags";
import { parseFormEmail, wasOpenedByConsultationForm, isConsultationFormEmail } from "../src/lib/medical-form-parser";

const APPLY = process.argv.includes("--apply");

async function records() {
  const all = await prisma.healthProfile.findMany({
    select: {
      id: true, subjectName: true, subjectPhone: true, sourceMessageId: true,
      complimentary: true, hasDuplicate: true, updatedAt: true,
    },
  });
  const ids = all.flatMap((r) => (r.sourceMessageId ? [r.sourceMessageId] : []));
  const emails = await prisma.message.findMany({
    where: { messageId: { in: ids } },
    select: { messageId: true, subject: true, body: true },
  });
  const fromConsultation = new Set(
    emails.filter((m) => parseFormEmail(m.subject, m.body)?.contact.complimentary).map((m) => m.messageId),
  );

  const moving = all.filter((r) => !r.complimentary && r.sourceMessageId && fromConsultation.has(r.sourceMessageId));
  const movingIds = new Set(moving.map((r) => r.id));
  const after = all.map((r) => ({ ...r, kind: r.complimentary || movingIds.has(r.id) }));

  const named = (r: { subjectName: string | null; subjectPhone: string | null }) =>
    r.subjectName?.trim() && r.subjectPhone?.trim() ? subjectKey(r.subjectName, r.subjectPhone) : null;
  const affected = new Set(moving.map(named).filter(Boolean));
  const groups = new Map<string, number>();
  for (const r of after) {
    const k = named(r);
    if (k) groups.set(`${r.kind}|${k}`, (groups.get(`${r.kind}|${k}`) ?? 0) + 1);
  }

  let reflagged = 0;
  for (const r of after) {
    const k = named(r);
    const hasDuplicate = k && affected.has(k) ? (groups.get(`${r.kind}|${k}`) ?? 0) > 1 : r.hasDuplicate;
    const moves = movingIds.has(r.id);
    if (hasDuplicate !== r.hasDuplicate) reflagged++;
    if (APPLY && (moves || hasDuplicate !== r.hasDuplicate)) {
      // updatedAt is written back: nobody edited the record.
      await prisma.healthProfile.update({
        where: { id: r.id },
        data: { complimentary: r.kind, hasDuplicate, updatedAt: r.updatedAt },
      });
    }
  }

  console.log(`Health records ${APPLY ? "moved" : "that would move"} to Complimentary: ${moving.length}`);
  console.log(`Duplicate flags ${APPLY ? "changed" : "that would change"}: ${reflagged}`);
}

async function leads() {
  const found = await prisma.enquiry.findMany({
    where: { source: { not: "complimentary" } },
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

  const moved = { live: 0, deleted: 0 };
  const left = new Map<string, number>();

  for (const lead of found) {
    const first = lead.messages[0] ?? null;
    if (lead.source !== "pre_arrival" && lead.source !== "email") {
      if (first && isConsultationFormEmail(first.subject, first.body) && !lead.deletedAt) {
        left.set(lead.source, (left.get(lead.source) ?? 0) + 1);
      }
      continue;
    }
    // A lead a staff member typed in is what they said it was.
    const typed = lead.activities.some((a) => (a.metadata as { manual?: boolean } | null)?.manual === true);
    if (typed || !wasOpenedByConsultationForm(first, lead.intakeNotes)) continue;
    moved[lead.deletedAt ? "deleted" : "live"]++;

    if (APPLY) {
      const tags = mergeLeadTags(lead.tags, lead.guest, { ...lead, source: "complimentary" });
      // updatedAt is written back: this corrects a record, nobody worked the lead.
      await prisma.enquiry.update({
        where: { id: lead.id },
        data: { source: "complimentary", tags, updatedAt: lead.updatedAt },
      });
    }
  }

  console.log(`\nLeads ${APPLY ? "moved" : "that would move"} to Complimentary: ${moved.live} live, ${moved.deleted} deleted`);
  console.log("Live leads whose first email is the form but came in another way (unchanged):");
  for (const [source, n] of left) console.log(`  ${String(n).padStart(3)}  ${source}`);
  if (!left.size) console.log("  none");
}

async function main() {
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");
  await records();
  await leads();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
