/**
 * Plivo webhook: the rep's leg ended — the authoritative finalizer for an
 * outbound call (duration, recording, final status).
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { touchLead } from "@/lib/enquiries";
import { verifyPlivoRequest, formToParams, isSafeRecordingUrl } from "@/lib/plivo";
import { logger } from "@/lib/logger";
import { outboundFinalStatus } from "@/lib/call-activity";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const form = await req.formData();
  if (!verifyPlivoRequest(req.nextUrl.pathname + req.nextUrl.search, formToParams(form), req.headers)) {
    logger.warn({ path: req.nextUrl.pathname }, "plivo outbound-hangup: invalid signature");
    return new Response("Forbidden", { status: 403 });
  }
  const callUUID = form.get("CallUUID") as string | null;
  const rawData = form.get("CustomData") as string | null;
  const duration = parseInt((form.get("Duration") as string | null) ?? "0", 10);
  const rawRecordingUrl = (form.get("RecordingUrl") as string | null) ??
    (form.get("RecordingURL") as string | null) ??
    null;
  const recordingUrl = rawRecordingUrl && isSafeRecordingUrl(rawRecordingUrl) ? rawRecordingUrl : null;
  if (rawRecordingUrl && !recordingUrl) {
    logger.warn({ callUUID }, "outbound-hangup: rejected unsafe recording URL");
  }
  const callState = form.get("CallStatus") as string | null;

  let customData: { callId?: string } = {};
  try { customData = JSON.parse(rawData ?? "{}"); } catch { /* ignore */ }

  logger.info({ callUUID, callState, duration, hasRecording: Boolean(recordingUrl) }, "plivo outbound-hangup");

  const where = customData.callId
    ? { id: customData.callId }
    : callUUID
      ? { callUUID }
      : null;
  if (!where) return new Response("OK", { status: 200 });

  // If outbound-customer-hangup already finalized this call as no_answer
  // (customer's leg never connected, so we REST-hung-up the rep's leg
  // ourselves) don't let this event — which fires as a side effect of that
  // same hangup — overwrite it back to "completed".
  const current = await prisma.call.findUnique({
    where,
    select: { id: true, status: true, answeredAt: true, guestId: true, enquiryId: true, repKeycloakId: true, repName: true, customerPhone: true },
  }).catch(() => null);

  const finalStatus = outboundFinalStatus(current?.status ?? null, callState);

  await prisma.call.update({
    where,
    data: {
      status: finalStatus,
      durationSec: duration,
      endedAt: new Date(),
      ...(recordingUrl && { recordingUrl, recordingDurSec: duration }),
      ...(callUUID && { callUUID }),
    },
  }).catch(() => null);

  // A finished call is activity on the lead — float its card to the top of
  // the board column, the same as an inbound message does. This is the
  // outbound rep-initiated leg, which is the common case.
  await touchLead(current?.enquiryId);

  // The rep placing the call is a staff action worth showing up in the lead's
  // Activity tab, the Activity Log and the Performance report — answered or
  // not. An unanswered call is usually ALREADY finalized by now (the guest-leg
  // webhook marks it no_answer and then hangs this leg up), so "was it already
  // finalized" can't decide whether to log it. A row already carrying this
  // call's id can: that is a replayed webhook.
  // A "completed" call that arrives already finalized is a replay too — only
  // this handler ever sets that status.
  const replayOfCompleted = current?.status === "completed";
  if (current?.guestId && current.repKeycloakId && !replayOfCompleted) {
    const logged = await prisma.activity
      .findFirst({
        where: { guestId: current.guestId, actionType: "call_made", metadata: { path: ["callId"], equals: current.id } },
        select: { id: true },
      })
      .catch(() => null);
    if (!logged) {
      const rep = await prisma.staffProfile
        .findUnique({ where: { keycloakId: current.repKeycloakId }, select: { role: true } })
        .catch(() => null);
      await prisma.activity.create({
        data: {
          guestId: current.guestId,
          enquiryId: current.enquiryId,
          actorSub: current.repKeycloakId,
          actorRole: rep?.role ?? "STAFF",
          actorName: current.repName ?? "Staff",
          actionType: "call_made",
          metadata: {
            callId: current.id,
            status: finalStatus,
            durationSec: duration,
            customerPhone: current.customerPhone,
            // answeredAt is stamped when the STAFF member picks up.
            repAnswered: current.answeredAt !== null,
            guestAnswered: current.status === "connected",
          },
        },
      }).catch(() => null);
    }
  }

  return new Response("OK", { status: 200 });
}
