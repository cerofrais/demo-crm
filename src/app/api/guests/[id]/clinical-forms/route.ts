import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission } from "@/lib/api";
import { createForm, listGuestForms } from "@/lib/clinical-forms/service";

export const dynamic = "force-dynamic";

// GET /api/guests/:id/clinical-forms — who the guest is, and every in-stay form
// filed under their card. No answers: the list never needs them.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.view");
    return ok(await listGuestForms(params.id, ctx.roles));
  });
}

const createSchema = z
  .object({
    formType: z.string().min(1).max(64),
    source: z.enum(["software", "scan"]).default("software"),
    /** Scans only: the date written on the paper. */
    formDate: z.string().max(10).optional(),
  })
  .strict();

// POST /api/guests/:id/clinical-forms — start a form (prefilled from what the
// CRM holds), or a record for a scanned paper form to attach files to.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.edit");
    const input = createSchema.parse(await req.json());
    return ok(await createForm({ ...input, guestId: params.id }, ctx), undefined, 201);
  });
}
