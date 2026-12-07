/**
 * Rewrite stored genders ("Female", "f", "femail") as "male" or "female", which
 * is all the lead filter and the Mr/Ms on messages recognise (see tidyGender in
 * lib/form-person.ts). What it cannot read is listed and left. Safe to re-run.
 *
 *   npx tsx scripts/tidy-guest-gender.ts            # DRY RUN
 *   npx tsx scripts/tidy-guest-gender.ts --apply
 */
import { prisma } from "../src/lib/prisma";
import { tidyGender } from "../src/lib/form-person";

async function main() {
  const apply = process.argv.includes("--apply");
  const groups = await prisma.guest.groupBy({
    by: ["gender"],
    where: { AND: [{ gender: { not: null } }, { gender: { notIn: ["male", "female", "other"] } }] },
    _count: { _all: true },
  });
  console.log(`${apply ? "APPLYING" : "DRY RUN — nothing will be written"}`);
  let cards = 0;
  let left = 0;
  for (const g of groups) {
    const from = g.gender!;
    const to = tidyGender(from);
    if (to === undefined) {
      left += g._count._all;
      console.log(`  ${JSON.stringify(from)} × ${g._count._all}: left for a person`);
      continue;
    }
    console.log(`  ${JSON.stringify(from)} -> ${to ?? "blank"} × ${g._count._all}`);
    cards += apply ? (await prisma.guest.updateMany({ where: { gender: from }, data: { gender: to } })).count : g._count._all;
  }
  console.log(`${apply ? "cards changed" : "cards to change"} ${cards} · left ${left}`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
