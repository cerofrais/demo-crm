/**
 * GET/PUT /api/permissions/role-access — the handful of capabilities an admin
 * can hand out without a deploy.
 *
 * Admin only, like the rest of the Permissions page. See lib/role-access.ts
 * for why these live apart from the RBAC matrix rather than making that
 * table editable.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ALL_ROLES, can } from "@/lib/rbac";
import {
  ALWAYS_ALLOWED_ROLE,
  ROLE_ACCESS_KEYS,
  invalidateRoleAccess,
  loadRoleAccess,
  rolesFor,
} from "@/lib/role-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEYS = ROLE_ACCESS_KEYS.map((k) => k.key) as [string, ...string[]];

const putSchema = z.object({
  key: z.enum(KEYS),
  roles: z.array(z.enum(ALL_ROLES as unknown as [string, ...string[]])).max(ALL_ROLES.length),
});

async function requireAdmin() {
  const ctx = await requireSession();
  if (!can(ctx.roles, "users.manage")) throw new ApiError("FORBIDDEN", "Admin only", 403);
  return ctx;
}

export async function GET() {
  return handle(async () => {
    await requireAdmin();
    const access = await loadRoleAccess();
    return ok({
      roles: ALL_ROLES,
      alwaysAllowedRole: ALWAYS_ALLOWED_ROLE,
      items: ROLE_ACCESS_KEYS.map((k) => ({
        key: k.key,
        label: k.label,
        description: k.description,
        roles: rolesFor(access, k.key),
        defaultRoles: k.defaultRoles,
        configured: access[k.key] !== undefined,
      })),
    });
  });
}

export async function PUT(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireAdmin();
    const { key, roles } = putSchema.parse(await req.json());

    // Stored without ADMIN whether or not it was sent: it is granted at read
    // time regardless, and keeping it out of the row stops the table from
    // implying it could ever be withdrawn.
    const stored = [...new Set(roles)].filter((r) => r !== ALWAYS_ALLOWED_ROLE);

    await prisma.roleAccessSetting.upsert({
      where: { key },
      create: { key, roles: stored, updatedBy: ctx.sub },
      update: { roles: stored, updatedBy: ctx.sub },
    });
    invalidateRoleAccess();

    return ok({ key, roles: rolesFor(await loadRoleAccess(), key) });
  });
}

/** Clears the row, putting the capability back to its built-in default. */
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    await requireAdmin();
    const key = req.nextUrl.searchParams.get("key");
    if (!key || !KEYS.includes(key)) {
      throw new ApiError("VALIDATION_ERROR", "Unknown capability", 400);
    }
    await prisma.roleAccessSetting.deleteMany({ where: { key } });
    invalidateRoleAccess();
    return ok({ key, roles: rolesFor(await loadRoleAccess(), key) });
  });
}
