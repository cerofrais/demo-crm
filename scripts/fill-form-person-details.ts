/**
 * Fill guest cards that are missing a gender or date of birth from the
 * pre-arrival forms already stored on them (see lib/form-person-backfill.ts).
 * Only empty fields are written. Safe to re-run.
 *
 *   npx tsx scripts/fill-form-person-details.ts            # DRY RUN: counts only
 *   npx tsx scripts/fill-form-person-details.ts --apply
 */
import { prisma } from "../src/lib/prisma";
import { planBackfill, type BackfillCard } from "../src/lib/form-person-backfill";

async function main() {
  const apply = process.argv.includes("--apply");
  const records = await prisma.healthProfile.findMany({
    where: { complimentary: false, sourceMessageId: { not: null }, guest: { OR: [{ gender: null }, { dateOfBirth: null }] } },
    select: {
      sourceMessageId: true,
      guest: { select: { id: true, fullName: true, gender: true, dateOfBirth: true, formAge: true, formAgeOn: true } },
    },
  });
  const ids = records.map((r) => r.sourceMessageId!);
  const messages = await prisma.message.findMany({
    where: { messageId: { in: ids } },
    select: { messageId: true, subject: true, body: true, createdAt: true },
  });
  const byId = new Map(messages.map((m) => [m.messageId, m]));
  const cards = new Map<string, BackfillCard>();
  for (const r of records) {
    const m = byId.get(r.sourceMessageId);
    if (!m) continue;
    const { id, ...guest } = r.guest;
    const card = cards.get(id) ?? { guestId: id, ...guest, forms: [] };
    card.forms.push({ subject: m.subject, body: m.body, sentAt: m.createdAt });
    cards.set(id, card);
  }

  const plans = [...cards.values()].map(planBackfill);
  const count = (key: "gender" | "dateOfBirth" | "formAge") => plans.filter((p) => p.fill[key] !== undefined).length;
  console.log(`${apply ? "APPLYING" : "DRY RUN — nothing will be written"}`);
  console.log(`cards looked at ${plans.length} · gender ${count("gender")} · date of birth ${count("dateOfBirth")} · stated age ${count("formAge")}`);
  console.log(`left for a person to check ${plans.filter((p) => p.review.length).length}`);

  if (apply) {
    let written = 0;
    for (const p of plans) {
      // One field at a time, each only while still empty: a card edited since it was read is left alone.
      const { gender, dateOfBirth, formAge, formAgeOn } = p.fill;
      if (gender) written += (await prisma.guest.updateMany({ where: { id: p.guestId, gender: null }, data: { gender } })).count;
      if (dateOfBirth) written += (await prisma.guest.updateMany({ where: { id: p.guestId, dateOfBirth: null }, data: { dateOfBirth } })).count;
      if (formAge) written += (await prisma.guest.updateMany({ where: { id: p.guestId, formAgeOn: null }, data: { formAge, formAgeOn } })).count;
    }
    console.log(`fields written ${written}`);
  }
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
