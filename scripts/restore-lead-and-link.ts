/**
 * Put a soft-deleted lead back on the board (the same thing the Deleted leads
 * screen's Restore does: back in the stage it was in, lost-since date cleared so
 * the auto-delete sweep never takes it again) and link it with another lead —
 * a spouse's, say — so the two sit together, owned by that lead's owner.
 *
 *   npx tsx scripts/restore-lead-and-link.ts --lead <enquiryId> --link-with <enquiryId>
 *   npx tsx scripts/restore-lead-and-link.ts --lead <id> --link-with <id> --lead <id> --link-with <id> --apply
 *
 * --lead and --link-with pair up in order. DRY RUN BY DEFAULT.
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
  const leads = args("--lead");
  const partners = args("--link-with");
  if (!leads.length || leads.length !== partners.length) throw new Error("needs matching --lead <id> and --link-with <id> pairs");

  const { prisma } = await import("../src/lib/prisma");
  const { restoreDeletedLead } = await import("../src/lib/deleted-leads");
  const { linkLeads } = await import("../src/lib/lead-links-service");
  const actor = { sub: "script:restore-lead-and-link", name: "Form import", role: "system" };

  console.log(`\n${apply ? "APPLYING" : "DRY RUN — nothing will be written"}\n`);

  for (let i = 0; i < leads.length; i++) {
    const [id, partnerId] = [leads[i], partners[i]];
    const lead = await prisma.enquiry.findUnique({
      where: { id },
      select: { stage: true, deletedAt: true, lostAt: true, guest: { select: { fullName: true, phone: true } } },
    });
    const partner = await prisma.enquiry.findUnique({
      where: { id: partnerId },
      select: { stage: true, deletedAt: true, assignedToSub: true, assignedToName: true, guest: { select: { fullName: true } } },
    });
    if (!lead || !partner) throw new Error(`lead ${!lead ? id : partnerId} not found`);
    if (partner.deletedAt) throw new Error(`${partner.guest.fullName}'s lead is deleted — can't link to it`);

    console.log(`${lead.guest.fullName} ${lead.guest.phone ?? ""}`);
    console.log(`  lead ${id}: ${lead.stage}, ${lead.deletedAt ? "deleted " + lead.deletedAt.toISOString().slice(0, 10) : "live"}`);
    console.log(`  → restore (stays ${lead.stage}, lost-since cleared), link with ${partner.guest.fullName} (${partner.stage}, owner ${partner.assignedToName ?? "none"})`);
    if (!apply) continue;

    if (lead.deletedAt) await restoreDeletedLead(id, actor);
    await linkLeads({ enquiryId: id, withIds: [partnerId], assignToSub: partner.assignedToSub, actor });
    console.log("  done");
  }
  if (!apply) console.log("\nRe-run with --apply to do it.");
  console.log("");
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
