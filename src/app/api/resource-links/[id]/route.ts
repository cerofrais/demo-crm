/**
 * PATCH  /api/resource-links/:id — edit a link, or archive/restore it.
 * DELETE /api/resource-links/:id — archive it. Links are never hard-deleted:
 *        a retired page comes back without being retyped.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handle, ok, requirePermission } from "@/lib/api";
import {
  archiveResourceLink,
  LinkError,
  restoreResourceLink,
  updateResourceLink,
} from "@/lib/resource-links-service";
import { LINK_DESCRIPTION_MAX, LINK_NAME_MAX, LINK_URL_MAX } from "@/lib/resource-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().min(1).max(LINK_NAME_MAX).optional(),
  url: z.string().min(1).max(LINK_URL_MAX).optional(),
  description: z.string().max(LINK_DESCRIPTION_MAX).nullish(),
  folderId: z.string().uuid().nullish(),
  archived: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("leads.manage");
    const { archived, ...fields } = patchSchema.parse(await req.json());
    try {
      if (archived === true) return ok(await archiveResourceLink(params.id, ctx.sub));
      if (archived === false) return ok(await restoreResourceLink(params.id));
      return ok(await updateResourceLink(params.id, fields));
    } catch (err) {
      if (err instanceof LinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("leads.manage");
    return ok(await archiveResourceLink(params.id, ctx.sub));
  });
}
