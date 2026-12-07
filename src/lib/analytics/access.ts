/**
 * Who may do what on the Analytics page. Server only.
 *
 * Looking takes analytics.view. Changing a dashboard takes analytics.manage as
 * well: dashboards are shared, so a role can be shown them without being able
 * to rearrange them for everyone else.
 */
import { ApiError, requirePermission, requireAllPermissions, type AuthContext } from "@/lib/api";
import { isFeatureEnabled } from "@/lib/features";
import { can, type AppRole } from "@/lib/rbac";

export function canViewAnalytics(roles: AppRole[]): boolean {
  return can(roles, "analytics.view");
}

export function canEditAnalytics(roles: AppRole[]): boolean {
  return can(roles, "analytics.view") && can(roles, "analytics.manage");
}

/** 404, not 403: a feature that is off does not exist on this deployment. */
function requireAnalyticsEnabled(): void {
  if (!isFeatureEnabled("analytics")) {
    throw new ApiError("NOT_FOUND", "Analytics is not enabled on this deployment", 404);
  }
}

export async function requireAnalyticsViewer(): Promise<AuthContext> {
  requireAnalyticsEnabled();
  return requirePermission("analytics.view");
}

export async function requireAnalyticsEditor(): Promise<AuthContext> {
  requireAnalyticsEnabled();
  return requireAllPermissions(["analytics.view", "analytics.manage"]);
}
