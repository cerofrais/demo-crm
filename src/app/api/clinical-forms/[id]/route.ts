import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission } from "@/lib/api";
import { deleteForm, getForm, saveForm } from "@/lib/clinical-forms/service";

export const dynamic = "force-dynamic";

// GET /api/clinical-forms/:id — one form with its answers, decrypted. A blob
// that cannot be decrypted is an error, never an empty form.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.view");
    return ok(await getForm(params.id, ctx.roles));
  });
}

const saveSchema = z
  .object({
    /** Validated against the form's definition in the service. */
    answers: z.record(z.unknown()),
    /** The updatedAt the client loaded — refused with 409 when stale. */
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

// PATCH /api/clinical-forms/:id — save the answers. On a completed form the
// previous answers are kept as a revision first.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.edit");
    const input = saveSchema.parse(await req.json());
    return ok(
      await saveForm(params.id, { answers: input.answers, expectedUpdatedAt: input.expectedUpdatedAt }, ctx),
    );
  });
}

// DELETE /api/clinical-forms/:id — a draft, with clinical.edit. A form that has
// been completed needs an Administrator and ?confirm=completed.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.edit");
    await deleteForm(
      params.id,
      { confirmCompleted: req.nextUrl.searchParams.get("confirm") === "completed" },
      ctx,
    );
    return ok({ deleted: true });
  });
}
