import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/features";
import { canEditAnalytics } from "@/lib/analytics/access";
import { PageHeader } from "@/components/app/page-header";
import { AnalyticsWorkspace } from "@/components/analytics/analytics-workspace";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({ searchParams }: { searchParams: { d?: string } }) {
  if (!isFeatureEnabled("analytics")) notFound();
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "analytics.view")) redirect("/leads");

  return (
    <div>
      <PageHeader
        title="Analytics"
        subtitle="Your own dashboards: who is enquiring, what becomes of them, and who comes to stay."
      />
      <AnalyticsWorkspace
        canEdit={canEditAnalytics(session.roles ?? [])}
        initialId={typeof searchParams.d === "string" ? searchParams.d : null}
      />
    </div>
  );
}
