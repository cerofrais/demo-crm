import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can, canMutateLeads, canViewLeadStage, isAdmin } from "@/lib/rbac";
import { STAGES } from "@/lib/kanban";
import { isFeatureEnabled } from "@/lib/features";
import { LeadsWorkspace } from "@/components/leads/leads-workspace";
import type { EnquiryDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function LeadsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const roles = session.roles ?? [];
  if (!can(roles, "leads.view")) redirect("/");

  // DEMO BRANCH: no server-side DB to read from — the board's own client-side
  // fetch (leads-workspace.tsx's debounced refetch, fires ~250ms after mount)
  // hits the fetch interceptor and populates the demo data almost immediately.
  const initial: EnquiryDTO[] = [];
  // Which columns this role may see. main reads the admin-edited table here;
  // that lives in Postgres, so the demo uses canViewLeadStage — the same code
  // rule visibleStagesNow() falls back to when a stage has no stored row.
  const visibleSet = new Set(
    STAGES.map((s) => s.id).filter((stage) => canViewLeadStage(roles, stage)),
  );

  return (
    <LeadsWorkspace
      initial={initial}
      canManage={can(roles, "leads.manage")}
      isAdmin={isAdmin(roles)}
      canFilterByPerson={can(roles, "leads.manage") || can(roles, "reports.allStaff")}
      canWorkLeads={canMutateLeads(roles)}
      canDelete={can(roles, "leads.delete")}
      canCreate={can(roles, "leads.manage") || can(roles, "leads.ownOnly")}
      canDoctorDecide={can(roles, "leads.doctorDecision")}
      canMarkConsultDone={can(roles, "leads.consultationDone")}
      canLinkLeads={can(roles, "leads.link")}
      canBookRoom={isFeatureEnabled("rooms") && can(roles, "rooms.manage")}
      // Every column is rendered for everyone; the ones this role cannot
      // see arrive locked and empty rather than missing, so the pipeline
      // reads as the same shape for the whole team.
      visibleStages={STAGES}
      lockedStages={STAGES.filter((s) => !visibleSet.has(s.id)).map((s) => s.id)}
      currentSub={session.user.sub}
    />
  );
}
