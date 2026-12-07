import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { DashboardWorkspace } from "@/components/dashboard/dashboard-workspace";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "dashboard.view")) redirect("/leads");

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Bird's-eye view of the pipeline — the last 7 days and the last 30 days."
      />
      <DashboardWorkspace />
    </div>
  );
}
