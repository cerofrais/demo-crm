import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/app/page-header";
import { RoomsWorkspace } from "@/components/rooms/rooms-workspace";

export const dynamic = "force-dynamic";

export default async function RoomsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const roles = session.roles ?? [];
  if (!can(roles, "rooms.view")) redirect("/leads");

  return (
    <div>
      <PageHeader
        title="Rooms"
        subtitle="Who is in which room, bookings, invoices, and the movement report."
      />
      <RoomsWorkspace canManage={can(roles, "rooms.manage")} canSettings={can(roles, "rooms.settings")} />
    </div>
  );
}
