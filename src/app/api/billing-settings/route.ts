import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { billingSettingsSchema } from "@/lib/stay-schemas";
import { getBillingSettings } from "@/lib/stays";

export const dynamic = "force-dynamic";

const view = (s: Awaited<ReturnType<typeof getBillingSettings>>) => ({
  legalName: s.legalName,
  addressLines: s.addressLines,
  gstin: s.gstin,
  stateName: s.stateName,
  sacCode: s.sacCode,
  gstRatePct: s.gstRatePct,
  bankDetails: s.bankDetails,
  invoicePrefix: s.invoicePrefix,
  footerNote: s.footerNote,
  invoiceSeqFy: s.invoiceSeqFy,
  invoiceSeq: s.invoiceSeq,
});

export async function GET() {
  return handle(async () => {
    await requirePermission("rooms.settings");
    return ok(view(await getBillingSettings()));
  });
}

/** PUT /api/billing-settings — who the invoice is from. The counter is not editable here. */
export async function PUT(req: NextRequest) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.settings");
    const input = billingSettingsSchema.parse(await req.json());
    const saved = await prisma.billingSettings.upsert({
      where: { id: "default" },
      create: { id: "default", ...input },
      update: input,
    });
    await prisma.activity.create({
      data: { actorSub: ctx.sub, actorRole: ctx.roles[0] ?? "STAFF", actorName: ctx.name, actionType: "billing_settings_updated", metadata: {} },
    });
    return ok(view(saved));
  });
}
