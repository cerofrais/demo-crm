/**
 * GET  /api/resource-links/folders — the folders, with live link counts.
 * POST /api/resource-links/folders — make one.
 *
 * Reading is open to anyone who can pick a link while writing a message —
 * the folders are how they find one. Making and renaming stays with whoever
 * manages the shared library.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handle, ok, requireAnyPermission, requirePermission } from "@/lib/api";
import { createLinkFolder, LinkError, listLinkFolders } from "@/lib/resource-links-service";
import { LINK_FOLDER_NAME_MAX, READ_LINKS } from "@/lib/resource-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({ name: z.string().min(1).max(LINK_FOLDER_NAME_MAX) });

export async function GET() {
  return handle(async () => {
    await requireAnyPermission([...READ_LINKS]);
    return ok(await listLinkFolders());
  });
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const ctx = await requirePermission("leads.manage");
    const { name } = createSchema.parse(await req.json());
    try {
      return ok(await createLinkFolder({ name, createdBy: ctx.sub }), undefined, 201);
    } catch (err) {
      if (err instanceof LinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}
