/**
 * GET/PUT /api/permissions/stage-visibility — which roles may see the leads
 * in each board column.
 *
 * Admin only, like the rest of the Permissions page. See
 * lib/stage-visibility.ts for what this does and does not control: it can
 * take sight of a column away from a role, never grant it the ability to
 * change anything.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ALL_ROLES, can } from "@/lib/rbac";
import { STAGES, STAGE_IDS } from "@/lib/kanban";
import {
  ALWAYS_VISIBLE_ROLE,
  defaultStageVisibility,
  invalidateStageVisibility,
  loadStageVisibility,
  viewersFor,
} from "@/lib/stage-visibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const putSchema = z.object({
  stage: z.enum(STAGE_IDS as [string, ...string[]]),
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
    const rules = await loadStageVisibility();
    const defaults = defaultStageVisibility();
    return ok({
      roles: ALL_ROLES,
      alwaysVisibleRole: ALWAYS_VISIBLE_ROLE,
      stages: STAGES.map((s) => ({
        id: s.id,
        label: s.label,
        description: s.description,
        accent: s.accent,
        /** The roles in force right now — stored row, or the code default. */
        roles: viewersFor(rules, s.id),
        /** What it would go back to if the row were cleared. */
        defaultRoles: defaults[s.id],
        /** False while this column still runs on the code default. */
        configured: rules[s.id] !== undefined,
      })),
    });
  });
}

export async function PUT(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireAdmin();
    const { stage, roles } = putSchema.parse(await req.json());

    // Stored without ADMIN whether or not it was sent: it is granted at read
    // time regardless, and keeping it out of the row stops the table from
    // implying it could ever be withdrawn.
    const stored = [...new Set(roles)].filter((r) => r !== ALWAYS_VISIBLE_ROLE);

    await prisma.stageVisibilityRule.upsert({
      where: { stage: stage as never },
      create: { stage: stage as never, roles: stored, updatedBy: ctx.sub },
      update: { roles: stored, updatedBy: ctx.sub },
    });
    invalidateStageVisibility();

    const rules = await loadStageVisibility();
    return ok({ stage, roles: viewersFor(rules, stage as never) });
  });
}

/** Clears a column's row, putting it back on the code default. */
export async function DELETE(req: NextRequest) {
  return handle(async () => {
    await requireAdmin();
    const stage = req.nextUrl.searchParams.get("stage");
    if (!stage || !STAGE_IDS.includes(stage as never)) {
      throw new ApiError("VALIDATION_ERROR", "Unknown column", 400);
    }
    await prisma.stageVisibilityRule.deleteMany({ where: { stage: stage as never } });
    invalidateStageVisibility();
    return ok({ stage, roles: defaultStageVisibility()[stage as never] });
  });
}
