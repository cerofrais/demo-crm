/**
 * GET  /api/resource-links — the shared link library.
 *      Readable by anyone who can send a message (the composer picker uses
 *      this) or who can see Resources. Archived links are left out unless
 *      ?includeArchived=1, which only the Links tab asks for.
 * POST /api/resource-links — add a link. Admin/Manager only, same as
 *      message templates: this is shared copy that goes out under the
 *      clinic's name, not a personal note.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handle, ok, requireAnyPermission, requirePermission } from "@/lib/api";
import { createResourceLink, LinkError, listResourceLinks } from "@/lib/resource-links-service";
import { LINK_DESCRIPTION_MAX, LINK_NAME_MAX, LINK_URL_MAX, READ_LINKS } from "@/lib/resource-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().min(1).max(LINK_NAME_MAX),
  url: z.string().min(1).max(LINK_URL_MAX),
  description: z.string().max(LINK_DESCRIPTION_MAX).nullish(),
  folderId: z.string().uuid().nullish(),
});

export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireAnyPermission([...READ_LINKS]);
    const includeArchived = req.nextUrl.searchParams.get("includeArchived") === "1";
    return ok(await listResourceLinks({ includeArchived }));
  });
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const ctx = await requirePermission("leads.manage");
    const input = createSchema.parse(await req.json());
    try {
      return ok(await createResourceLink({ ...input, createdBy: ctx.sub }), undefined, 201);
    } catch (err) {
      if (err instanceof LinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}
