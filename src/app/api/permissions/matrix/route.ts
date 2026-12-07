/**
 * PUT/DELETE /api/permissions/matrix — edit what a role may do.
 *
 * Admin only. See lib/role-permissions.ts for how the edited matrix reaches
 * `can()`, and lib/rbac.ts's setPermissionOverrides for why ADMIN is not
 * editable here.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ALL_ROLES, can, defaultPermissionsFor, permissionsFor, type AppRole } from "@/lib/rbac";
import { ALWAYS_ALLOWED_ROLE } from "@/lib/role-access";
import { invalidatePermissionMatrix, loadPermissionMatrix } from "@/lib/role-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every permission that exists, from the built-in matrix — see role-permissions.ts. */
const KNOWN = [...new Set(ALL_ROLES.flatMap((r) => defaultPermissionsFor(r)))] as [string, ...string[]];

const EDITABLE_ROLES = ALL_ROLES.filter((r) => r !== ALWAYS_ALLOWED_ROLE) as [string, ...string[]];

const putSchema = z.object({
  role: z.enum(EDITABLE_ROLES),
  permissions: z.array(z.enum(KNOWN)).max(KNOWN.length),
});

async function requireAdmin() {
  const ctx = await requireSession();
  if (!can(ctx.roles, "users.manage")) throw new ApiError("FORBIDDEN", "Admin only", 403);
  return ctx;
}

export async function PUT(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireAdmin();
    const { role, permissions } = putSchema.parse(await req.json());

    await prisma.rolePermissionOverride.upsert({
      where: { role },
      create: { role, permissions: [...new Set(permissions)], updatedBy: ctx.sub },
      update: { permissions: [...new Set(permissions)], updatedBy: ctx.sub },
    });
    // Reloaded, not just invalidated: the response reports the role's new
    // list, and reading it back through a stale cache would show the admin
    // the state they just replaced.
    invalidatePermissionMatrix();
    await loadPermissionMatrix();

    return ok({ role, permissions: permissionsFor(role as AppRole) });
  });
}

/** Clears the row, putting the role back to its built-in list. */
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    await requireAdmin();
    const role = req.nextUrl.searchParams.get("role");
    if (!role || !(EDITABLE_ROLES as string[]).includes(role)) {
      throw new ApiError("VALIDATION_ERROR", "Unknown or non-editable role", 400);
    }
    await prisma.rolePermissionOverride.deleteMany({ where: { role } });
    invalidatePermissionMatrix();
    await loadPermissionMatrix();
    return ok({ role, permissions: permissionsFor(role as AppRole) });
  });
}
