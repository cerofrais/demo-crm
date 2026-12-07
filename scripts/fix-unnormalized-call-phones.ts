/**
 * =============================================================================
 * Repair the leads opened by the hangup webhook's unnormalized caller ID.
 *
 *   npx tsx scripts/fix-unnormalized-call-phones.ts            # dry run
 *   npx tsx scripts/fix-unnormalized-call-phones.ts --apply    # write
 *
 * The recovery path in api/plivo/inbound-hangup — the one that invents a Call
 * row for a call our flow never answered — wrote Plivo's raw `From` to
 * customerPhone instead of running it through normalizeInboundPhone, which
 * every other Plivo route does. So the number landed as bare digits,
 * "919000652517" rather than "+919000652517", and two things followed:
 *
 *   1. computeSystemTags tags anything whose phone doesn't start with "+91"
 *      as `foreign`. Three Indian mobiles sat on the board as foreign leads.
 *   2. Guest.phone is unique on the E.164 form, so the bare number matched no
 *      existing guest and createLeadFromCall opened a SECOND guest for a
 *      caller we already knew — then routed her call by round-robin rather
 *      than to her own owner, because the lookup that would have found him
 *      was keyed on the phone that didn't match.
 *
 * The webhook is fixed. This repairs the rows it already wrote:
 *
 *   • Call.customerPhone  — normalized, so the Calls screen matches the guest.
 *   • Guest.phone         — normalized, UNLESS an E.164 twin already exists.
 *   • a twin             — everything on the bare guest (calls, messages,
 *                           activities, documents, …) moves to the real one,
 *                           its lead's notes and tags fold into the real
 *                           lead the way mergeDuplicateSubmission would have,
 *                           and the shell lead and guest are soft-deleted
 *                           with the phone released off the unique index.
 *   • lead tags           — resynced, which drops the false `foreign`, and
 *                           the removable `missed-call` tag added, since
 *                           every one of these came from a call nobody
 *                           answered (see MISSED_CALL_TAG).
 *
 * Guests already soft-deleted are left alone: a human has been through them
 * and merged by hand, and re-normalizing a deleted row's phone would only
 * collide with the live twin they merged it into.
 * =============================================================================
 */
import { prisma } from "../src/lib/prisma";
import { normalizeInboundPhone } from "../src/lib/plivo";
import { MISSED_CALL_TAG } from "../src/lib/calls";
import { mergeLeadTags, slugifyTag } from "../src/lib/lead-tags";

const APPLY = process.argv.includes("--apply");

async function main() {
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");

  const bare = await prisma.guest.findMany({
    where: { phone: { not: null }, NOT: { phone: { startsWith: "+" } } },
    include: { enquiries: { orderBy: { createdAt: "asc" } } },
  });

  console.log(`${bare.length} guest(s) with an unnormalized phone\n`);

  for (const guest of bare) {
    const raw = guest.phone!;
    const normalized = normalizeInboundPhone(raw);
    const label = `${raw} -> ${normalized}  (${guest.fullName})`;

    if (guest.deletedAt) {
      console.log(`SKIP  ${label}\n      already soft-deleted — merged by hand on ${guest.deletedAt.toISOString().slice(0, 10)}`);
      continue;
    }

    const twin = await prisma.guest.findUnique({
      where: { phone: normalized },
      include: { enquiries: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } } },
    });

    if (!twin) {
      // createLeadFromCall uses the number as the placeholder NAME too, so
      // the card is titled with the same bad value the board shows. Only
      // renamed when it is still that placeholder — never over a real name
      // somebody has since typed in.
      const renaming = guest.fullName === raw;
      console.log(
        `FIX   ${label}\n      no twin — normalizing the phone` +
          (renaming ? " and the placeholder name" : "") +
          `, resyncing ${guest.enquiries.length} lead(s)`,
      );
      if (APPLY) {
        await prisma.guest.update({
          where: { id: guest.id },
          data: { phone: normalized, ...(renaming ? { fullName: normalized } : {}) },
        });
        for (const e of guest.enquiries) await retagLead(e.id);
      }
      continue;
    }

    // A twin means this guest is a duplicate of somebody real. The twin is
    // authoritative: it has the actual name (ours is the phone number used as
    // a placeholder), and in every case seen so far the conversation and the
    // work happened there.
    const target = twin.enquiries[0] ?? null;
    console.log(
      `MERGE ${label}\n      duplicate of ${twin.fullName} (${twin.id})` +
        (target ? `\n      folding into lead ${target.id} (${target.source}, ${target.stage})` : "\n      twin has no live lead — moving the lead across instead"),
    );

    if (!APPLY) continue;

    // Every table holding a nullable guestId that must follow the merge.
    // Listed one by one rather than driven off a name array so the compiler
    // checks each one — a model added to the schema and forgotten here shows
    // up as rows orphaned on a deleted guest, which is silent.
    const where = { guestId: guest.id };
    const data = { guestId: twin.id };
    const moved: Array<[string, number]> = [
      ["call", (await prisma.call.updateMany({ where, data })).count],
      ["message", (await prisma.message.updateMany({ where, data })).count],
      ["activity", (await prisma.activity.updateMany({ where, data })).count],
      ["document", (await prisma.document.updateMany({ where, data })).count],
      // Alongside their attached files, which the line above has moved.
      ["clinicalForm", (await prisma.clinicalForm.updateMany({ where, data })).count],
      ["aiDecision", (await prisma.aiDecision.updateMany({ where, data })).count],
    ];
    for (const [table, count] of moved) {
      if (count) console.log(`      ${table}: ${count} row(s) moved`);
    }

    for (const shell of guest.enquiries) {
      if (!target) {
        // Nothing to fold into — the lead itself becomes the twin's.
        await prisma.enquiry.update({ where: { id: shell.id }, data: { guestId: twin.id } });
        await retagLead(shell.id);
        continue;
      }

      // Exactly what mergeDuplicateSubmission writes for a second submission
      // on a different channel: the extra source recorded as a tag, and the
      // shell's own notes appended rather than dropped.
      const dupTag = slugifyTag(`also ${shell.source}`);
      const noteLine =
        `[duplicate merged] ${new Date().toISOString()} — also came in via ${shell.source}` +
        ` (lead ${shell.id}, opened ${shell.createdAt.toISOString()}, unnormalized caller ID)` +
        (shell.intakeNotes ? `\n${shell.intakeNotes}` : "");

      const fresh = await prisma.enquiry.findUniqueOrThrow({ where: { id: target.id } });
      await prisma.enquiry.update({
        where: { id: target.id },
        data: {
          tags: Array.from(new Set([...fresh.tags, dupTag, MISSED_CALL_TAG])),
          intakeNotes: fresh.intakeNotes ? `${fresh.intakeNotes}\n${noteLine}` : noteLine,
          lastActivityAt: new Date(),
        },
      });
      // Calls that moved to the twin's guest above still point at the shell
      // lead, which is about to be deleted.
      await prisma.call.updateMany({
        where: { enquiryId: shell.id },
        data: { enquiryId: target.id },
      });
      await prisma.activity.updateMany({
        where: { enquiryId: shell.id },
        data: { enquiryId: target.id },
      });
      await prisma.enquiry.update({
        where: { id: shell.id },
        data: { deletedAt: new Date() },
      });
      await retagLead(target.id);
      console.log(`      lead ${shell.id} folded in and soft-deleted`);
    }

    // The phone has to come off the unique index or it blocks the twin — and
    // the twin is the record that should own this number. Soft-deleted rather
    // than erased so the merge stays auditable.
    await prisma.guest.update({
      where: { id: guest.id },
      data: { phone: null, deletedAt: new Date() },
    });
    console.log(`      guest ${guest.id} soft-deleted, phone released`);
  }

  // The Call rows themselves, including any whose guest was already handled.
  const calls = await prisma.call.findMany({
    where: { NOT: { customerPhone: { startsWith: "+" } } },
    select: { id: true, callUUID: true, customerPhone: true, startedAt: true },
  });
  console.log(`\n${calls.length} call row(s) with an unnormalized customerPhone`);
  for (const c of calls) {
    const normalized = normalizeInboundPhone(c.customerPhone);
    console.log(`      ${c.customerPhone} -> ${normalized}  ${c.startedAt.toISOString()}`);
    if (APPLY) {
      await prisma.call.update({ where: { id: c.id }, data: { customerPhone: normalized } });
    }
  }

  // So the tag is a real entry in the picker rather than a value that only
  // exists on cards — the same upsert createEnquiry does for an ingested tag.
  if (APPLY) {
    await prisma.tag.upsert({
      where: { value: MISSED_CALL_TAG },
      update: {},
      create: { value: MISSED_CALL_TAG, category: "custom", createdBy: "system" },
    });
    console.log(`\nregistered the "${MISSED_CALL_TAG}" tag in the shared vocabulary`);
  }

  console.log(APPLY ? "\nDone.\n" : "\nDry run complete — re-run with --apply to write.\n");
}

/** Resync a lead's system tags (dropping the false `foreign`) and mark it as
 *  the missed call it was. */
async function retagLead(enquiryId: string) {
  const e = await prisma.enquiry.findUnique({
    where: { id: enquiryId },
    include: { guest: true },
  });
  if (!e) return;
  const merged = mergeLeadTags([...e.tags, MISSED_CALL_TAG], e.guest, e);
  await prisma.enquiry.update({ where: { id: enquiryId }, data: { tags: merged } });
  console.log(`      lead ${enquiryId} tags: ${merged.join(", ")}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
