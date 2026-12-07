import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** GET /api/stays/:id/history — what changed, and every email the client was sent. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("rooms.view");
    const [changes, notifications] = await Promise.all([
      prisma.stayChange.findMany({ where: { stayId: params.id }, orderBy: { createdAt: "desc" }, take: 100 }),
      prisma.stayNotification.findMany({ where: { stayId: params.id }, orderBy: { sentAt: "desc" }, take: 50 }),
    ]);
    return ok({
      changes: changes.map((c) => ({ revision: c.revision, summary: c.summary, actorName: c.actorName, at: c.createdAt.toISOString() })),
      notifications: notifications.map((n) => ({
        kind: n.kind,
        revision: n.revision,
        toEmail: n.toEmail,
        subject: n.subject,
        changes: n.changes,
        sentByName: n.sentByName,
        at: n.sentAt.toISOString(),
      })),
    });
  });
}
