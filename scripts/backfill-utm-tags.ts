/**
 * =============================================================================
 * Tag the web leads already on the board with the campaign they came in on.
 *
 *   npx tsx scripts/backfill-utm-tags.ts            # dry run, changes nothing
 *   npx tsx scripts/backfill-utm-tags.ts --apply    # write
 *
 * The site's form notification has always carried a "Page URL" line, and the
 * parser has always kept it — written into intake notes as "Submitted via:
 * <url>". Nothing read it, so a lead that cost money through a Google Search
 * ad was indistinguishable on the board from one that arrived organically.
 * inbound-mail now tags new submissions (see lib/utm.ts); this is the
 * catch-up for everything that came in before it did.
 *
 * Two places to read the URL from, in order:
 *   1. the original form email, still on the lead's message thread — the
 *      authoritative copy, and the only one for a lead whose notes have since
 *      been edited;
 *   2. the "Submitted via:" line in intakeNotes, for a lead whose email has
 *      been pruned or which was created before the thread was linked.
 *
 * Writes the short canonical tag, and appends the campaign string verbatim to
 * the notes if it isn't recorded there already. Additive only: no existing
 * tag is removed and no note is rewritten, so running it twice is a no-op.
 * =============================================================================
 */
import { prisma } from "../src/lib/prisma";
import { parseWebsiteFormEmail } from "../src/lib/website-form-parser";
import { formatUtmNote, parseUtm, utmTags, type UtmParams } from "../src/lib/utm";

const APPLY = process.argv.includes("--apply");
/**
 * Soft-deleted leads are skipped by default — they are off the board and most
 * reads exclude them.
 *
 * Worth including deliberately for campaign reporting: six of the tracked
 * submissions on file belong to leads that were lost and soft-deleted, all of
 * them from the Instagram bio or ChatGPT, and a campaign's numbers that count
 * only the leads that survived say the acquisition was free of failures.
 */
const INCLUDE_DELETED = process.argv.includes("--include-deleted");

/** The URL out of a "Submitted via: <url>" line, if the notes carry one. */
function pageUrlFromNotes(notes: string): string | null {
  const m = /^\s*Submitted via:\s*(\S+)\s*$/im.exec(notes);
  return m ? m[1] : null;
}

async function main() {
  console.log(APPLY ? "\nAPPLYING changes\n" : "\nDRY RUN — nothing will be written\n");

  const enquiries = await prisma.enquiry.findMany({
    where: INCLUDE_DELETED ? {} : { deletedAt: null },
    select: {
      id: true,
      tags: true,
      intakeNotes: true,
      createdAt: true,
      source: true,
      deletedAt: true,
      guest: { select: { fullName: true } },
      messages: {
        where: { direction: "inbound", channel: "email" },
        orderBy: { createdAt: "asc" },
        select: { body: true },
      },
    },
  });

  let scanned = 0;
  let tagged = 0;
  let noted = 0;
  let alreadyDone = 0;
  const byTag = new Map<string, number>();
  const unusable: string[] = [];

  for (const e of enquiries) {
    let pageUrl: string | null = null;
    let from = "";

    for (const m of e.messages) {
      const form = parseWebsiteFormEmail(m.body);
      if (form?.pageUrl) {
        pageUrl = form.pageUrl;
        from = "email";
        break;
      }
    }
    if (!pageUrl && e.intakeNotes) {
      pageUrl = pageUrlFromNotes(e.intakeNotes);
      if (pageUrl) from = "notes";
    }
    if (!pageUrl) continue;

    const utm: UtmParams | null = parseUtm(pageUrl);
    if (!utm) continue;
    scanned++;

    const tags = utmTags(utm);
    if (!tags.length) {
      // Tracking present but nothing worth tagging — a mis-parsed source, or
      // a campaign that is all boilerplate. Listed rather than silently
      // skipped, so a source worth adding to SOURCE_TAGS is visible.
      unusable.push(`${e.id}  ${utm.campaign ?? utm.source ?? "?"}`);
      continue;
    }

    const missingTags = tags.filter((t) => !e.tags.includes(t));
    const note = formatUtmNote(utm);
    // The campaign string itself, not the formatted line: the notes may hold
    // it in a different shape (the raw URL, or a line written by an earlier
    // version of formatUtmNote) and it should not be appended twice.
    const verbatim = utm.campaign ?? utm.source ?? "";
    const noteMissing =
      note != null && !(e.intakeNotes ?? "").includes(note) && verbatim.length > 0
        ? !((e.intakeNotes ?? "").includes(`Campaign: ${verbatim}`) ||
            (e.intakeNotes ?? "").includes(`Traffic source: ${verbatim}`))
        : false;

    if (!missingTags.length && !noteMissing) {
      alreadyDone++;
      continue;
    }

    for (const t of missingTags) byTag.set(t, (byTag.get(t) ?? 0) + 1);
    console.log(
      `${e.createdAt.toISOString().slice(0, 10)}  ${(e.guest.fullName ?? "").slice(0, 24).padEnd(24)} ` +
        `${missingTags.length ? `+${missingTags.join(",")}` : "(tagged)"}` +
        `${noteMissing ? "  +note" : ""}  [${from}]${e.deletedAt ? " (deleted)" : ""}`,
    );
    if (noteMissing) console.log(`${" ".repeat(38)}${note}`);

    if (APPLY) {
      await prisma.enquiry.update({
        where: { id: e.id },
        data: {
          ...(missingTags.length ? { tags: [...e.tags, ...missingTags] } : {}),
          ...(noteMissing
            ? { intakeNotes: e.intakeNotes ? `${e.intakeNotes}\n${note}` : note }
            : {}),
        },
      });
      // One reusable chip in the picker rather than a value that exists on
      // cards but not in the list — the same upsert createEnquiry does.
      for (const t of missingTags) {
        await prisma.tag.upsert({
          where: { value: t },
          update: {},
          create: { value: t, category: "custom", createdBy: "system" },
        });
      }
    }
    if (missingTags.length) tagged++;
    if (noteMissing) noted++;
  }

  console.log(
    `\n${scanned} lead(s) carry tracking on their page URL` +
      (INCLUDE_DELETED ? " (soft-deleted included)" : " (soft-deleted excluded — pass --include-deleted)"),
  );
  console.log(`${tagged} tagged, ${noted} note(s) added, ${alreadyDone} already done`);
  if (byTag.size) {
    console.log("\ntags written:");
    for (const [t, n] of [...byTag].sort((a, b) => b[1] - a[1])) {
      console.log(`  ${n.toString().padStart(4)}  ${t}`);
    }
  }
  if (unusable.length) {
    console.log(`\n${unusable.length} with tracking but nothing taggable:`);
    for (const u of unusable.slice(0, 20)) console.log(`  ${u}`);
  }
  console.log(APPLY ? "\nDone.\n" : "\nDry run complete — re-run with --apply to write.\n");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
