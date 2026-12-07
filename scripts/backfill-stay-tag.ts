/**
 * Give the `stay` tag to every guest who has converted at least once.
 *
 * Going forward refreshGuestVisited adds it the moment a lead reaches Converted
 * (lib/guest-visits.ts). This covers the guests who converted before that
 * existed. Safe to re-run: guests who already have the tag are skipped, and
 * nothing is ever removed.
 *
 *   npx tsx scripts/backfill-stay-tag.ts                              # report
 *   npx tsx scripts/backfill-stay-tag.ts --apply                      # tag them
 *   npx tsx scripts/backfill-stay-tag.ts --include-past-stay-imports  # ALSO tag guests bulk-imported
 *                                                                     # from past-stay lists "past-stay"
 *
 * "Converted" means a live lead in the Converted stage (checked in / completed).
 * The past-stay imports are a different group — people who stayed before the CRM
 * held their record — so they get their own `past-stay` tag, not `stay`.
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

async function main() {
  loadEnv();
  const apply = process.argv.includes("--apply");
  const withImports = process.argv.includes("--include-past-stay-imports");
  const { prisma } = await import("../src/lib/prisma");
  const { addGuestTag } = await import("../src/lib/tags-service");
  const { STAY_TAG, isStayGuestTag } = await import("../src/lib/guest-visits");

  const converted = await prisma.guest.findMany({
    where: { deletedAt: null, enquiries: { some: { deletedAt: null, stage: "converted" } }, NOT: { tags: { has: STAY_TAG } } },
    select: { id: true, fullName: true },
    orderBy: { fullName: "asc" },
  });
  const alreadyConverted = await prisma.guest.count({
    where: { deletedAt: null, enquiries: { some: { deletedAt: null, stage: "converted" } }, tags: { has: STAY_TAG } },
  });

  const PAST_STAY_TAG = "past-stay";
  let imports: Array<{ id: string; fullName: string | null }> = [];
  if (withImports) {
    const candidates = await prisma.guest.findMany({
      where: { deletedAt: null, NOT: { tags: { hasSome: [STAY_TAG, PAST_STAY_TAG] } } },
      select: { id: true, fullName: true, tags: true },
    });
    const have = new Set(converted.map((g) => g.id));
    imports = candidates.filter((g) => g.tags.some(isStayGuestTag) && !have.has(g.id));
  }

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);
  console.log(`  converted at least once, to be tagged   ${String(converted.length).padStart(5)}`);
  console.log(`  converted, already tagged               ${String(alreadyConverted).padStart(5)}`);
  if (withImports) console.log(`  past-stay imports, to be tagged         ${String(imports.length).padStart(5)}`);
  else console.log(`  (past-stay imports not included — add --include-past-stay-imports)`);
  console.log(`\n  first few: ${converted.slice(0, 6).map((g) => g.fullName ?? "—").join(", ")}${converted.length > 6 ? ", …" : ""}\n`);

  if (apply) {
    for (const g of converted) await addGuestTag(g.id, STAY_TAG, "script:backfill-stay-tag");
    console.log(`  ${converted.length} guest(s) tagged "${STAY_TAG}".`);
    if (withImports) {
      for (const g of imports) await addGuestTag(g.id, PAST_STAY_TAG, "script:backfill-stay-tag");
      console.log(`  ${imports.length} guest(s) tagged "${PAST_STAY_TAG}".`);
    }
    console.log();
  } else {
    console.log("  Re-run with --apply.\n");
  }
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
