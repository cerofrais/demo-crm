import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { canAny } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { DeletedLeadsExplorer } from "@/components/deleted/deleted-leads-explorer";

export const dynamic = "force-dynamic";

export default async function DeletedLeadsPage() {
  // Checked here rather than in middleware, which cannot read the
  // admin-edited permission matrix — see src/middleware.ts.
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAny(session.roles ?? [], ["leads.delete", "leads.viewDeleted"])) redirect("/leads");

  return (
    <div>
      <PageHeader
        title="Deleted Leads"
        subtitle="Soft-deleted leads and everything kept with them — activity, emails, WhatsApp chats, call recordings, remarks, tasks and documents. Read-only, admin only."
      />
      <DeletedLeadsExplorer />
    </div>
  );
}
