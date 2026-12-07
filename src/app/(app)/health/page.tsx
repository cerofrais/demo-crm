import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can, canAny, canUploadDocCategory, isAdmin } from "@/lib/rbac";
import { HealthWorkspace, type HealthSection } from "@/components/health/health-workspace";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function HealthPage({
  searchParams,
}: {
  searchParams: { section?: string; guest?: string; form?: string };
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!canAny(session.roles ?? [], ["health.view", "clinical.view"])) redirect("/leads");

  // Reading and editing are separate permissions — Viewer holds only the
  // first. Passed down so the editors render read-only rather than showing
  // Save and Delete buttons that the API would refuse.
  const roles = session.roles ?? [];
  const sections = [
    ...(can(roles, "health.view") ? (["pre-arrival", "complimentary"] as const) : []),
    ...(can(roles, "clinical.view") ? (["forms"] as const) : []),
  ];
  const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const guestId = uuid(searchParams.guest);
  const named = ["forms", "complimentary", "pre-arrival"].find((s) => s === searchParams.section) as
    | HealthSection
    | undefined;
  // A link to a guest that names no section lands on the list that has them.
  let wanted: HealthSection = named ?? "pre-arrival";
  if (!named && guestId && can(roles, "health.view")) {
    const records = await prisma.healthProfile.findMany({ where: { guestId }, select: { complimentary: true } });
    if (records.length && records.every((r) => r.complimentary)) wanted = "complimentary";
  }

  return (
    <HealthWorkspace
      sections={[...sections]}
      canEditPreArrival={can(roles, "health.edit")}
      formPermissions={{
        canEdit: can(roles, "clinical.edit"),
        canAttach: canUploadDocCategory(roles, "medical"),
        canIssueUhid: can(roles, "uhid.issue"),
        canEditUhid: can(roles, "uhid.edit"),
        canViewPreArrival: can(roles, "health.view"),
        isAdmin: isAdmin(roles),
      }}
      initialSection={sections.includes(wanted) ? wanted : sections[0]}
      initialForms={guestId ? { guestId, formId: uuid(searchParams.form) } : null}
    />
  );
}
