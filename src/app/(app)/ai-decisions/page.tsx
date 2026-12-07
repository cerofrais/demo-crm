import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { AiDecisionsClient } from "./ai-decisions-client";

export const dynamic = "force-dynamic";

/** Server shell around the client page — see activity/page.tsx for why. */
export default async function AiDecisionsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "ai.audit")) redirect("/leads");
  return <AiDecisionsClient />;
}
