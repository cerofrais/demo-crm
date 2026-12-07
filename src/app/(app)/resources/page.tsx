import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can, canDeleteDocuments } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { ResourcesWorkspace } from "@/components/resources/resources-workspace";

export const dynamic = "force-dynamic";

export default async function ResourcesPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const roles = session.roles ?? [];
  if (
    !can(roles, "documents.operational") &&
    !can(roles, "documents.medical") &&
    !can(roles, "documents.private")
  ) {
    redirect("/");
  }

  return (
    <div>
      <PageHeader
        title="Resources"
        subtitle="Shared library — brochures, consent forms and operational documents to attach, plus the links staff drop into a WhatsApp message or an email."
      />
      <ResourcesWorkspace
        canDeleteDocuments={canDeleteDocuments(roles)}
        // Same bar as message templates: shared copy that goes out under the
        // clinic's name is managed by whoever manages leads, not by anyone
        // who can merely see the Resources page.
        canManageLinks={can(roles, "leads.manage")}
      />
    </div>
  );
}
