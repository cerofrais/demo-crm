/**
 * PATCH  /api/resource-links/folders/:id — rename.
 * DELETE /api/resource-links/folders/:id — remove the folder. Its links are
 *        unfiled, never deleted (schema onDelete: SetNull) — losing a folder
 *        is an organising mistake, losing the links in it would be a real one.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handle, ok, requirePermission } from "@/lib/api";
import { deleteLinkFolder, LinkError, renameLinkFolder } from "@/lib/resource-links-service";
import { LINK_FOLDER_NAME_MAX } from "@/lib/resource-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z.object({ name: z.string().min(1).max(LINK_FOLDER_NAME_MAX) });

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("leads.manage");
    const { name } = patchSchema.parse(await req.json());
    try {
      return ok(await renameLinkFolder(params.id, name));
    } catch (err) {
      if (err instanceof LinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("leads.manage");
    return ok(await deleteLinkFolder(params.id));
  });
}
