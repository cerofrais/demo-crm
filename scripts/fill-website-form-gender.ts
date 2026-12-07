/**
 * Fill guest cards that have no gender from the Mr/Ms on the website forms
 * already stored on them (see lib/website-gender-backfill.ts). Only empty
 * fields are written. Safe to re-run.
 *
 *   npx tsx scripts/fill-website-form-gender.ts            # DRY RUN: counts only
 *   npx tsx scripts/fill-website-form-gender.ts --apply
 *
 * --apply prints one "filled <guest id> <gender>" line per card written, which
 * is what undoing the run would need: keep the output.
 */
import { prisma } from "../src/lib/prisma";
import { planWebsiteGender, type GenderCard } from "../src/lib/website-gender-backfill";

async function main() {
  const apply = process.argv.includes("--apply");
  const mails = await prisma.message.findMany({
    where: { channel: "email", direction: "inbound", guestId: { not: null }, body: { contains: "name", mode: "insensitive" } },
    select: { subject: true, body: true, createdAt: true, guest: { select: { id: true, fullName: true, gender: true } } },
  });
  const cards = new Map<string, GenderCard>();
  for (const m of mails) {
    if (!m.guest) continue;
    const { id, ...guest } = m.guest;
    const card = cards.get(id) ?? { ...guest, mails: [] };
    card.mails.push({ subject: m.subject, body: m.body ?? "", sentAt: m.createdAt });
    cards.set(id, card);
  }

  const plans = [...cards].map(([id, card]) => ({ id, card, plan: planWebsiteGender(card) }));
  const count = (test: (p: (typeof plans)[number]) => boolean) => plans.filter(test).length;
  const fills = plans.flatMap(({ id, card, plan }) => (plan.kind === "fill" ? [{ id, was: card.gender, gender: plan.gender }] : []));

  console.log(apply ? "APPLYING" : "DRY RUN — nothing will be written");
  console.log(`cards with a titled website form ${count((p) => p.plan.kind !== "no_title")}`);
  console.log(`to fill ${fills.length}: male ${fills.filter((f) => f.gender === "male").length}, female ${fills.filter((f) => f.gender === "female").length}`);
  console.log(`already the same ${count((p) => p.plan.kind === "agrees")}`);
  for (const [card, form] of [["female", "male"], ["male", "female"]]) {
    console.log(`left alone: card says ${card}, form says ${form} ${count((p) => p.plan.kind === "differs" && p.plan.card === card && p.plan.form === form)}`);
  }
  console.log(`left alone: card says something else ${count((p) => p.plan.kind === "differs" && !["female", "male"].includes(p.plan.card))}`);
  console.log(`left alone: the titled forms name somebody else ${count((p) => p.plan.kind === "other_name")}`);

  if (apply) {
    let written = 0;
    for (const f of fills) {
      // Only while still empty: a card edited since it was read is left alone.
      const { count: n } = await prisma.guest.updateMany({ where: { id: f.id, gender: f.was }, data: { gender: f.gender } });
      written += n;
      if (n) console.log(`filled ${f.id} ${f.gender}`);
    }
    console.log(`cards written ${written}`);
  }
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
