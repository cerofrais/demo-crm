import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission } from "@/lib/api";
import { setFormStatus } from "@/lib/clinical-forms/service";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    action: z.enum(["complete", "reopen"]),
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

// POST /api/clinical-forms/:id/status — mark completed, or reopen.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("clinical.edit");
    const input = schema.parse(await req.json());
    return ok(
      await setFormStatus(params.id, { action: input.action, expectedUpdatedAt: input.expectedUpdatedAt }, ctx),
    );
  });
}
