import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { VisitHistory } from "@/components/guests/visit-history";

export const dynamic = "force-dynamic";

export default async function VisitHistoryPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const roles = session.roles ?? [];
  if (!can(roles, "visits.view")) redirect("/leads");

  return (
    <div>
      <PageHeader title="Visit History" subtitle="Past and upcoming stays, from the retreat's guest list and room bookings." />
      <VisitHistory canOpenGuests={can(roles, "guests.view")} />
    </div>
  );
}
