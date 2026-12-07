import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { ActivityLogClient } from "./activity-client";

export const dynamic = "force-dynamic";

/**
 * Server shell around the client page, for one reason: the permission check.
 *
 * It used to be done by middleware, which runs on the Edge and cannot read
 * the admin-edited permission matrix — see src/middleware.ts. Every guarded
 * route now checks here, where the matrix is in memory.
 */
export default async function ActivityLogPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "reports.allStaff")) redirect("/leads");
  return <ActivityLogClient />;
}
