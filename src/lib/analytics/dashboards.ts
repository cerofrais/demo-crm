/** The saved, shared dashboards. Server only. */
import type { AnalyticsDashboard, Prisma } from "@prisma/client";
import type { z } from "zod";
import { ApiError, type AuthContext } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import {
  MAX_DASHBOARDS,
  parseStoredWidgets,
  type createDashboardSchema,
  type DashboardDTO,
  type updateDashboardSchema,
} from "./schema";
import { starterWidgets } from "./templates";

export function toDashboardDTO(row: AnalyticsDashboard): DashboardDTO {
  const { widgets, unreadable } = parseStoredWidgets(row.widgets);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    widgets,
    unreadable,
    createdByName: row.createdByName,
    updatedByName: row.updatedByName,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDashboards(): Promise<DashboardDTO[]> {
  const rows = await prisma.analyticsDashboard.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDashboardDTO);
}

export async function createDashboard(
  input: z.output<typeof createDashboardSchema>,
  actor: AuthContext,
): Promise<DashboardDTO> {
  const existing = await prisma.analyticsDashboard.aggregate({ _count: true, _max: { sortOrder: true } });
  if (existing._count >= MAX_DASHBOARDS) {
    throw new ApiError("LIMIT", `There are already ${MAX_DASHBOARDS} dashboards. Delete one first.`, 400);
  }
  const row = await prisma.analyticsDashboard.create({
    data: {
      name: input.name,
      description: input.description ?? null,
      widgets: (input.template === "starter" ? starterWidgets() : []) as unknown as Prisma.InputJsonValue,
      sortOrder: (existing._max.sortOrder ?? -1) + 1,
      createdBySub: actor.sub,
      createdByName: actor.name,
    },
  });
  return toDashboardDTO(row);
}

export async function updateDashboard(
  id: string,
  input: z.output<typeof updateDashboardSchema>,
  actor: AuthContext,
): Promise<DashboardDTO> {
  // The version check is part of the write, so two saves arriving together
  // cannot both pass it.
  const { count } = await prisma.analyticsDashboard.updateMany({
    where: { id, updatedAt: new Date(input.expectedUpdatedAt) },
    data: {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.widgets !== undefined && { widgets: input.widgets as unknown as Prisma.InputJsonValue }),
      updatedByName: actor.name,
      updatedAt: new Date(),
    },
  });
  const row = await prisma.analyticsDashboard.findUnique({ where: { id } });
  if (!row) throw new ApiError("NOT_FOUND", "That dashboard has been deleted.", 404);
  if (count === 0) {
    throw new ApiError(
      "CONFLICT",
      `${row.updatedByName ?? "Someone"} changed this dashboard while you were editing. It has been reloaded — make your change again.`,
      409,
    );
  }
  return toDashboardDTO(row);
}

export async function deleteDashboard(id: string): Promise<void> {
  const { count } = await prisma.analyticsDashboard.deleteMany({ where: { id } });
  if (count === 0) throw new ApiError("NOT_FOUND", "That dashboard has already been deleted.", 404);
}
