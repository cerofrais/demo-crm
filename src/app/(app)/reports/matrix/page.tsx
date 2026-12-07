import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { TagMatrix } from "@/components/reports/tag-matrix";

export const dynamic = "force-dynamic";

export default async function TagMatrixPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "reports.own")) redirect("/leads");

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Source × stage" subtitle="The source × stage matrix, with tags you can leave out." />
      </div>
      <TagMatrix />
    </div>
  );
}
