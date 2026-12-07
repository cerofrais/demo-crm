import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { PermissionsManager } from "@/components/permissions/permissions-manager";

export const dynamic = "force-dynamic";

export default async function PermissionsPage() {
  // Checked here rather than in middleware, which cannot read the
  // admin-edited permission matrix — see src/middleware.ts.
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "users.manage")) redirect("/leads");

  return (
    <div>
      <PageHeader
        title="Permissions"
        subtitle="What every role can do, which board columns it can see, and exactly what each staff member's own role grants them. Admin only."
      />
      <PermissionsManager />
    </div>
  );
}
