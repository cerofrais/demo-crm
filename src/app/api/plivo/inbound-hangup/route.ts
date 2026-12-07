/**
 * Plivo webhook: inbound call ended.
 * Captures duration + recording URL. Also doubles as the <Dial> `action`
 * callback (see inboundAnswerXml) — Plivo posts here mid-call, with the
 * caller still on the line, when the rung rep never picked up.
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { touchLead } from "@/lib/enquiries";
import {
  verifiedPlivoBase,
  formToParams,
  isSafeRecordingUrl,
  noAnswerFallbackXml,
  huntNextRepXml,
  hangupXml,
  normalizeInboundPhone,
} from "@/lib/plivo";
import { completeNextRnrTask } from "@/lib/tasks";
import { createLeadFromCall, MISSED_STATUSES, pickAvailableRep, type CallAssignmentRestriction } from "@/lib/calls";
import { internalPhoneKind } from "@/lib/whatsapp";
import { getCallCategoryAssignmentSettings } from "@/lib/lead-assignment";
import { logger } from "@/lib/logger";
import type { CallStatus } from "@prisma/client";

export const runtime = "nodejs";

// DialStatus is only present on the <Dial> `action` callback — the caller is
// still connected when this fires. Its absence means this is the
// Application's final hangup_url, i.e. the call is genuinely over.
const MISSED_DIAL_STATUSES = new Set(["no-answer", "busy", "timeout", "cancel"]);
// "cancel" = the caller hung up before the rep answered — no one left to
// play a message to.
const PLAYABLE_MISSED_STATUSES = new Set(["no-answer", "busy", "timeout"]);
const IN_FLIGHT_STATUSES = new Set(["initiated", "ringing", "connected"]);

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const signedBase = verifiedPlivoBase(req.nextUrl.pathname + req.nextUrl.search, formToParams(form), req.headers);
  if (signedBase === null) {
    logger.warn({ path: req.nextUrl.pathname }, "plivo inbound-hangup: invalid signature");
    return new Response("Forbidden", { status: 403 });
  }
  const callUUID = form.get("CallUUID") as string | null;
  const dialStatus = form.get("DialStatus") as string | null;
  const callState = form.get("CallStatus") as string | null;

  logger.info({ callUUID, dialStatus, callState }, "plivo inbound-hangup");

  if (!callUUID) return new Response("OK", { status: 200 });

  /**
   * A call Plivo never answered leaves no row for us to update.
   *
   * Every write below is an UPDATE keyed on callUUID, and the only place a
   * Call row is created is inbound-answer. So a caller who hangs up during
   * setup — Plivo reports call_state "DELAYED NEGOTIATION", answer_time
   * null, duration 0 — never reaches inbound-answer, and this webhook then
   * found nothing, returned 200 and dropped the call silently. One such
   * call on 24 Sep was invisible in the CRM while sitting plainly in
   * Plivo's own log.
   *
   * So the row is created here when it is missing. Inbound only: an
   * outbound row is written by our own click-to-call before Plivo is
   * involved, so a missing one there means something different and should
   * not be invented.
   */
  // Normalized, exactly as inbound-answer does it. Plivo reports the caller
  // ID as bare digits ("919876543210"), and the raw value was being written
  // straight to customerPhone here — the one Plivo route that skipped
  // normalizeInboundPhone. A row stored that way matches no Guest (phone is
  // always E.164), so createLeadFromCall below opened a SECOND guest for a
  // caller we already knew, and computeSystemTags tagged three Indian
  // mobiles `foreign` because they did not start with "+91".
  const from = normalizeInboundPhone((form.get("From") as string | null) ?? "") || null;
  const existing = await prisma.call
    .findUnique({ where: { callUUID }, select: { id: true } })
    .catch(() => null);
  const direction = (form.get("Direction") as string | null) ?? "inbound";
  let recovered = false;
  if (!existing && from && direction === "inbound") {
    const created = await prisma.call
      .create({
        data: {
          direction: "inbound",
          // Never "completed", whatever CallStatus says: our call flow never
          // ran for this call, so nobody here answered it.
          status: "no_answer",
          callUUID,
          customerPhone: from,
          startedAt: new Date(),
          endedAt: new Date(),
          durationSec: 0,
        },
        select: { id: true },
      })
      .catch((err) => {
        // A racing duplicate webhook is the expected failure here (callUUID
        // is unique) — not worth an error, and the second one proceeds as a
        // normal update.
        logger.info({ err, callUUID }, "plivo inbound-hangup: could not recover call row");
        return null;
      });
    recovered = Boolean(created);
    if (recovered) {
      logger.info({ callUUID, from }, "plivo inbound-hangup: recovered a call never answered");
    }
  }

  if (dialStatus && MISSED_DIAL_STATUSES.has(dialStatus)) {
    const call = await prisma.call.findUnique({
      where: { callUUID },
      select: { id: true, guestId: true, enquiryId: true, customerPhone: true, repKeycloakId: true, repName: true },
    }).catch(() => null);
    if (!call) return new Response("OK", { status: 200 });

    // "cancel" = the caller hung up before this rep answered — no one left
    // on the line to ring further or to play a message to. Otherwise, try
    // the next eligible rep who hasn't already been rung on this call
    // before giving up — see huntNextRepXml.
    if (dialStatus !== "cancel") {
      const tried = (req.nextUrl.searchParams.get("tried") ?? "").split(",").filter(Boolean);

      // Same "brand-new caller under a category restriction" rule
      // inbound-answer applied for the first rep — re-derived per hop
      // rather than stored, since nothing about it changes mid-call.
      let restrict: CallAssignmentRestriction | undefined;
      if (!call.guestId) {
        const callSettings = await getCallCategoryAssignmentSettings().catch(() => null);
        if (callSettings && callSettings.eligibleSubs.length > 0) {
          restrict = { subs: callSettings.eligibleSubs, strategy: callSettings.strategy };
        }
      }

      const nextRep = await pickAvailableRep(restrict, tried);
      if (nextRep) {
        await prisma.call.update({
          where: { callUUID },
          data: { repKeycloakId: nextRep.keycloakId, repName: nextRep.displayName, repPhone: nextRep.phone },
        }).catch(() => null);
        await prisma.activity.create({
          data: {
            guestId: call.guestId,
            enquiryId: call.enquiryId,
            actorSub: "plivo-call-routing",
            actorRole: "system",
            actorName: "Call routing",
            actionType: "call_hunt_next",
            metadata: { from: call.repName, to: nextRep.displayName, reason: dialStatus },
          },
        }).catch(() => null);

        // Build call-flow URLs on the origin Plivo actually reached us through,
  // not the configured primary — otherwise a fallback-routed call sends the
  // next hop back to the tunnel that just failed.
  const appUrl = signedBase;
        const nextTried = [...tried, nextRep.keycloakId].map(encodeURIComponent).join(",");
        logger.info({ callUUID, from: call.repKeycloakId, to: nextRep.keycloakId }, "plivo inbound-hangup: hunting to next rep");
        return huntNextRepXml(
          nextRep.phone,
          `${appUrl}/api/plivo/inbound-hangup?tried=${nextTried}`,
          `${appUrl}/api/plivo/recording-callback?callId=${call.id}`,
        );
      }
    }

    // "voicemail" here means "we played the busy/no-answer announcement",
    // not that the caller left one — the enum's closest fit for "an
    // automated message stood in for a live conversation."
    const missedStatus: CallStatus = dialStatus === "cancel" ? "no_answer" : "voicemail";
    await prisma.call.update({
      where: { callUUID },
      data: { status: missedStatus, endedAt: new Date() },
    }).catch(() => null);

    if (call.guestId) {
      await prisma.activity.create({
        data: {
          guestId: call.guestId,
          enquiryId: call.enquiryId,
          actorSub: "plivo-missed-call",
          actorRole: "system",
          actorName: "Missed call",
          actionType: "call_missed",
          metadata: { dialStatus, customerPhone: call.customerPhone },
        },
      }).catch(() => null);
    }

    return PLAYABLE_MISSED_STATUSES.has(dialStatus) ? noAnswerFallbackXml() : hangupXml();
  }

  const duration = parseInt((form.get("Duration") as string | null) ?? "0", 10);
  const rawRecordingUrl = (form.get("RecordingUrl") as string | null) ??
    (form.get("RecordingURL") as string | null) ??
    null;
  // Only persist a recording URL that points at a safe (non-internal) https host.
  const recordingUrl = rawRecordingUrl && isSafeRecordingUrl(rawRecordingUrl) ? rawRecordingUrl : null;
  if (rawRecordingUrl && !recordingUrl) {
    logger.warn({ callUUID }, "inbound-hangup: rejected unsafe recording URL");
  }

  // This route can fire a second time as the Application's final hangup_url
  // after we've already classified the call as missed/voicemail above —
  // Plivo reports the overall CallStatus as "completed" at that point (our
  // own Speak+Hangup technically completed), which would otherwise silently
  // overwrite the correct missed/voicemail status back to "completed".
  const current = await prisma.call.findUnique({
    where: { callUUID },
    select: {
      status: true,
      enquiryId: true,
      guestId: true,
      customerPhone: true,
      repKeycloakId: true,
      repName: true,
    },
  }).catch(() => null);
  // `recovered` excluded deliberately: a row this request just created is
  // already in a settled status (no_answer), which would otherwise read as
  // "a previous webhook classified this" and skip the lead creation, the
  // card float and the activity row below — the very work it exists for.
  const alreadyClassified = !recovered && current && !IN_FLIGHT_STATUSES.has(current.status);

  const finalStatus: CallStatus = alreadyClassified
    ? current.status
    // A recovered row means our call flow never ran, so "completed" — which
    // is what Plivo reports once its own leg ends — would be a lie.
    : recovered ? "no_answer"
    : callState === "no-answer" || callState === "busy" || callState === "timeout" ? "no_answer"
    : callState === "failed" ? "failed"
    : "completed";

  await prisma.call.update({
    where: { callUUID },
    data: {
      status: finalStatus,
      durationSec: duration,
      endedAt: new Date(),
      ...(recordingUrl && { recordingUrl, recordingDurSec: duration }),
    },
  }).catch(() => null);

  // A guest ringing in is activity on their lead whether or not anyone
  // reached them — float the card to the top of its column. Guarded on the
  // genuine finalization so a replayed webhook doesn't keep re-floating it.
  if (!alreadyClassified) await touchLead(current?.enquiryId);

  // Only on the genuine finalization moment, not a replayed/duplicate
  // webhook for a call that was already accounted for.
  if (!alreadyClassified && finalStatus === "completed" && current?.enquiryId) {
    await completeNextRnrTask(current.enquiryId).catch((err) =>
      logger.error({ err, enquiryId: current.enquiryId }, "inbound-hangup: failed to advance RNR cadence"),
    );
  }

  /**
   * A call from a number with no existing lead becomes one — whether or not
   * anybody answered it.
   *
   * Missed calls used to be excluded, which meant somebody who rang, waited
   * and gave up left nothing behind but a row on the Calls screen that
   * needed a human to notice and click Add. A missed call from a stranger
   * is a person who wanted to talk to us; whether it turns out to be a
   * wrong number is a judgement for whoever picks it up, not one to make by
   * discarding it.
   *
   * An answered call is owned by the rep who answered. A missed one is
   * owned by the last rep it rang — they are the one who missed it — and
   * falls to the unassigned queue when it never rang anybody at all. It also
   * carries the removable `missed-call` tag so the board can tell the two
   * apart; see MISSED_CALL_TAG.
   *
   * Keyed on the call having no LEAD, not on it having no guest. The guest
   * test assumed "we know who this is, so they already have one", and a
   * guest with no lead is not rare: there are thousands, left behind by
   * bulk imports and by guest-only captures where lead creation failed.
   * inbound-answer matches the caller by phone and stamps guestId, so those
   * calls looked handled and opened nothing — Sravanthi Ella Siri rang for
   * 3m40s on 7 Oct, was recorded and scored, and never reached the board.
   *
   * Safe for the guest: createEnquiry reuses an existing record by phone and
   * never overwrites its name, so a real name is not replaced by the number
   * createLeadFromCall passes as a fallback.
   */
  let guestId = current?.guestId ?? null;
  let enquiryId = current?.enquiryId ?? null;
  const worthALead = finalStatus === "completed" || MISSED_STATUSES.includes(finalStatus);
  // Our own lines and staff mobiles ring in like anyone else. Onboarding one
  // as a lead is the same mistake the WhatsApp ingest guards against — see
  // internalPhoneKind — and a missed internal call is the likeliest of all
  // to happen, since staff ring the office all day.
  const internal = current?.customerPhone ? await internalPhoneKind(current.customerPhone) : null;
  // A blocked caller must not get a lead out of ringing us.
  const blocked = current?.customerPhone
    ? await prisma.guest
        .findFirst({ where: { phone: current.customerPhone }, select: { isBlocked: true } })
        .then((g) => g?.isBlocked === true)
        .catch(() => false)
    : false;

  if (!alreadyClassified && worthALead && current && !current.enquiryId && !internal && !blocked) {
    await createLeadFromCall(
      callUUID,
      current.customerPhone,
      current.repKeycloakId,
      current.repName,
      finalStatus !== "completed",
    );
    const linked = await prisma.call
      .findUnique({ where: { callUUID }, select: { guestId: true, enquiryId: true } })
      .catch(() => null);
    guestId = linked?.guestId ?? null;
    enquiryId = linked?.enquiryId ?? null;
  }

  // The rep who answered is a staff action worth showing up in the Activity
  // Log/Performance report — previously only a MISSED inbound call ever
  // wrote an Activity row (as a system event); an answered one was invisible.
  if (!alreadyClassified && finalStatus === "completed" && current?.repKeycloakId && guestId) {
    const rep = await prisma.staffProfile
      .findUnique({ where: { keycloakId: current.repKeycloakId }, select: { role: true } })
      .catch(() => null);
    await prisma.activity.create({
      data: {
        guestId,
        enquiryId,
        actorSub: current.repKeycloakId,
        actorRole: rep?.role ?? "STAFF",
        actorName: current.repName ?? "Staff",
        actionType: "call_answered",
        metadata: { status: finalStatus, durationSec: duration, customerPhone: current.customerPhone },
      },
    }).catch(() => null);
  }

  return new Response("OK", { status: 200 });
}
