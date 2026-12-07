import { prisma } from "./prisma";
import { createEnquiry } from "./enquiry-service";
import { pickFromEligiblePool, type LeadAssignmentStrategy } from "./lead-assignment";
import { logger } from "./logger";
import type { CallDirection, CallStatus, CallRoutingScope, Prisma } from "@prisma/client";
import { offSubsToday } from "./staff-availability";
import { tagListFilter, type TagMatch } from "./tag-match";
import { callTranscriptStatus } from "./ai/call-analysis-queue";
export type { CallRoutingScope };

/** Restricts inbound-call routing to a specific set of staff — set only for
 *  a brand-new caller (no existing guest/enquiry) when the admin lead-
 *  assignment page has configured the "call" category. Existing customers'
 *  calls keep routing to their normal owner/sticky rep regardless. */
export interface CallAssignmentRestriction {
  subs: string[];
  strategy: LeadAssignmentStrategy;
}

/** StaffProfile.role values eligible for inbound routing under each scope. `null` = no filter (any role). */
const ROUTING_SCOPE_ROLES: Record<CallRoutingScope, string[] | null> = {
  reception: ["RECEPTION"],
  sales: ["SALES"],
  reception_sales: ["RECEPTION", "SALES"],
  all: null,
};

export interface CallCoachingDTO {
  hookLine?: string;
  explanation?: string;
  professionalism?: string;
  nextSteps?: string;
}

export interface CallDTO {
  id: string;
  direction: CallDirection;
  status: CallStatus;
  callUUID: string | null;
  guestId: string | null;
  guestName: string | null;
  guestPhone: string | null;
  enquiryId: string | null;
  repKeycloakId: string | null;
  repName: string | null;
  repPhone: string | null;
  customerPhone: string;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
  hasRecording: boolean;
  recordingDurSec: number | null;
  tags: string[];
  notes: string | null;
  transcript: string | null;
  transcriptEnglish: string | null;
  transcriptLanguage: string | null;
  /** Why there is no transcript, or that one is still coming. Null when the
   *  call has one — see callTranscriptStatus. */
  transcriptStatus: string | null;
  aiSummary: string | null;
  aiScore: number | null;
  aiTags: string[];
  aiSuggestions: CallCoachingDTO | null;
  aiAnalyzedAt: string | null;
}

function toDTO(c: {
  id: string;
  direction: CallDirection;
  status: CallStatus;
  callUUID: string | null;
  guestId: string | null;
  enquiryId: string | null;
  repKeycloakId: string | null;
  repName: string | null;
  repPhone: string | null;
  customerPhone: string;
  startedAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  durationSec: number;
  recordingUrl: string | null;
  recordingDurSec: number | null;
  tags: string[];
  notes: string | null;
  transcript: string | null;
  transcriptEnglish: string | null;
  transcriptLanguage: string | null;
  transcriptAttempts: number;
  transcriptError: string | null;
  aiSummary: string | null;
  aiScore: number | null;
  aiTags: string[];
  aiSuggestions: Prisma.JsonValue;
  aiAnalyzedAt: Date | null;
  guest: { fullName: string; phone: string | null } | null;
}): CallDTO {
  return {
    id: c.id,
    direction: c.direction,
    status: c.status,
    callUUID: c.callUUID,
    guestId: c.guestId,
    guestName: c.guest?.fullName ?? null,
    guestPhone: c.guest?.phone ?? null,
    enquiryId: c.enquiryId,
    repKeycloakId: c.repKeycloakId,
    repName: c.repName,
    repPhone: c.repPhone,
    customerPhone: c.customerPhone,
    startedAt: c.startedAt.toISOString(),
    answeredAt: c.answeredAt?.toISOString() ?? null,
    endedAt: c.endedAt?.toISOString() ?? null,
    durationSec: c.durationSec,
    hasRecording: Boolean(c.recordingUrl),
    recordingDurSec: c.recordingDurSec,
    tags: c.tags,
    notes: c.notes,
    transcript: c.transcript,
    transcriptEnglish: c.transcriptEnglish,
    transcriptLanguage: c.transcriptLanguage,
    transcriptStatus: callTranscriptStatus(c),
    aiSummary: c.aiSummary,
    aiScore: c.aiScore,
    aiTags: c.aiTags,
    aiSuggestions: (c.aiSuggestions as CallCoachingDTO | null) ?? null,
    aiAnalyzedAt: c.aiAnalyzedAt?.toISOString() ?? null,
  };
}

const INCLUDE = { guest: { select: { fullName: true, phone: true } } } as const;

// F12: `repKeycloakId` scopes the result to a single rep's calls. Callers that
// can't see all staff (no reports.allStaff) MUST pass their own id here, or a
// RECEPTION user could enumerate every call for any guest/enquiry.
export async function getCallsForGuest(
  guestId: string,
  repKeycloakId?: string,
): Promise<CallDTO[]> {
  const rows = await prisma.call.findMany({
    where: { guestId, ...(repKeycloakId ? { repKeycloakId } : {}) },
    include: INCLUDE,
    orderBy: { startedAt: "desc" },
    take: 50,
  });
  return rows.map(toDTO);
}

export async function getCallsForEnquiry(
  enquiryId: string,
  repKeycloakId?: string,
): Promise<CallDTO[]> {
  const rows = await prisma.call.findMany({
    where: { enquiryId, ...(repKeycloakId ? { repKeycloakId } : {}) },
    include: INCLUDE,
    orderBy: { startedAt: "desc" },
    take: 50,
  });
  return rows.map(toDTO);
}

export interface CallsListFilter {
  direction?: CallDirection;
  status?: CallStatus;
  repKeycloakId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  cursor?: string; // startedAt ISO
  /** Missed/unattended inbound calls from a number with no matching lead yet —
   * the "new caller" tab, distinct from a missed call on an EXISTING lead
   * (which already surfaces via that lead's own Activity log). */
  unattendedOnly?: boolean;
  /** Only calls on leads carrying these tags — any of them, or all of them. */
  tags?: string[];
  tagMatch?: TagMatch;
}

/** The statuses the Calls screen files under "missed" — no_answer, voicemail
 *  (our announcement played), and failed. */
export const MISSED_STATUSES: CallStatus[] = ["no_answer", "voicemail", "failed"];

/**
 * Which calls a filter selects. The list and the chart above it both build
 * their query from this, so what the totals count is always what the list shows.
 */
export function callsWhere(filter: CallsListFilter): Prisma.CallWhereInput {
  return {
    ...(filter.direction && { direction: filter.direction }),
    ...(filter.status && { status: filter.status }),
    ...(filter.repKeycloakId && { repKeycloakId: filter.repKeycloakId }),
    // The date range and the page cursor both bound startedAt, so they share
    // one condition. As separate keys the cursor would replace the range.
    ...((filter.dateFrom || filter.dateTo || filter.cursor) && {
      startedAt: {
        ...(filter.dateFrom && { gte: filter.dateFrom }),
        ...(filter.dateTo && { lte: filter.dateTo }),
        ...(filter.cursor && { lt: new Date(filter.cursor) }),
      },
    }),
    ...(filter.unattendedOnly && {
      guestId: null,
      direction: "inbound" as const,
      status: { in: MISSED_STATUSES },
    }),
    // A call's tags are its lead's. A call with no lead can't match a tag.
    ...(filter.tags?.length && {
      enquiry: { tags: tagListFilter(filter.tags, filter.tagMatch ?? "any") },
    }),
  };
}

export async function listCalls(filter: CallsListFilter, limit = 30): Promise<{ items: CallDTO[]; nextCursor: string | null }> {
  const rows = await prisma.call.findMany({
    where: callsWhere(filter),
    include: INCLUDE,
    orderBy: { startedAt: "desc" },
    take: limit + 1,
  });
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: items.map(toDTO),
    nextCursor: hasMore ? items[items.length - 1].startedAt.toISOString() : null,
  };
}

/** Which staff role(s) are eligible for inbound call routing. */
export async function getCallRoutingSettings(): Promise<{ scope: CallRoutingScope }> {
  const row = await prisma.callRoutingSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton" },
    update: {},
  });
  return { scope: row.scope };
}

export async function setCallRoutingSettings(scope: CallRoutingScope): Promise<{ scope: CallRoutingScope }> {
  const row = await prisma.callRoutingSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", scope },
    update: { scope },
  });
  return { scope: row.scope };
}

/** Resolve available rep phone. Default strategy is round-robin by fewest
 *  active calls; when `restrict` narrows the pool with "round_robin"
 *  strategy, cycles through that pool instead via the shared cursor picker.
 *  `excludeSubs` drops specific reps from the pool entirely — used by the
 *  inbound-call hunt (see inbound-hangup route) to ring the next rep rather
 *  than one who already didn't pick up. */
export async function pickAvailableRep(
  restrict?: CallAssignmentRestriction,
  excludeSubs: string[] = [],
): Promise<{ keycloakId: string; displayName: string; phone: string } | null> {
  const { scope } = await getCallRoutingSettings();
  const eligibleRoles = ROUTING_SCOPE_ROLES[scope];
  // Off-days apply to the phone too: being off means off. isOnline stays the
  // separate manual "out right now" switch, so both are checked.
  const offToday = await offSubsToday(
    (await prisma.staffProfile.findMany({ select: { keycloakId: true } })).map((p) => p.keycloakId),
  );
  const profiles = await prisma.staffProfile.findMany({
    where: {
      isOnline: true,
      phone: { not: null },
      ...(offToday.length && { keycloakId: { notIn: offToday } }),
      ...(eligibleRoles && { role: { in: eligibleRoles } }),
      ...(restrict && { keycloakId: { in: restrict.subs } }),
      ...(excludeSubs.length && { keycloakId: { notIn: excludeSubs } }),
    },
  });
  if (!profiles.length) return null;

  if (restrict?.strategy === "round_robin") {
    const picked = await pickFromEligiblePool("call", "round_robin", profiles);
    const match = picked ? profiles.find((p) => p.keycloakId === picked.sub) : null;
    return match ? { keycloakId: match.keycloakId, displayName: match.displayName, phone: match.phone! } : null;
  }

  // Count active calls per rep
  const activeCounts = await prisma.call.groupBy({
    by: ["repKeycloakId"],
    where: { status: { in: ["ringing", "connected"] }, repKeycloakId: { not: null } },
    _count: { id: true },
  });
  const countMap = new Map(activeCounts.map((r) => [r.repKeycloakId, r._count.id]));

  const picked = profiles.reduce((best, cur) => {
    const bestCount = countMap.get(best.keycloakId) ?? 0;
    const curCount = countMap.get(cur.keycloakId) ?? 0;
    return curCount < bestCount ? cur : best;
  });

  return { keycloakId: picked.keycloakId, displayName: picked.displayName, phone: picked.phone! };
}

/** True if `keycloakId` has no in-progress call right now. */
async function isFree(keycloakId: string): Promise<boolean> {
  const active = await prisma.call.count({
    where: { repKeycloakId: keycloakId, status: { in: ["ringing", "connected"] } },
  });
  return active === 0;
}

/**
 * Routing priority for an inbound call:
 *   1. The lead's CRM-assigned owner (`assignedToSub`), if online, eligible
 *      under the current routing scope, and not already on a call.
 *   2. Sticky routing: whoever last completed a call with this number, same
 *      eligibility check — continuity for the customer, and the rep already
 *      has context.
 *   3. Round-robin across everyone eligible (fewest active calls).
 * Each step falls through to the next when its candidate doesn't qualify
 * (not found, offline, no phone, role outside the current scope, or busy).
 */
export async function pickRepForCaller(
  customerPhone: string,
  assignedToSub?: string | null,
  restrict?: CallAssignmentRestriction,
): Promise<{ keycloakId: string; displayName: string; phone: string } | null> {
  const { scope } = await getCallRoutingSettings();
  const eligibleRoles = ROUTING_SCOPE_ROLES[scope];
  const inScope = (role: string | null) => !eligibleRoles || (role != null && eligibleRoles.includes(role));
  const inRestriction = (sub: string) => !restrict || restrict.subs.includes(sub);

  if (assignedToSub) {
    const owner = await prisma.staffProfile.findUnique({ where: { keycloakId: assignedToSub } });
    if (
      owner?.isOnline &&
      owner.phone &&
      inScope(owner.role) &&
      inRestriction(owner.keycloakId) &&
      (await isFree(owner.keycloakId))
    ) {
      return { keycloakId: owner.keycloakId, displayName: owner.displayName, phone: owner.phone };
    }
  }

  const lastConnected = await prisma.call.findFirst({
    where: {
      customerPhone,
      direction: "inbound",
      status: "completed",
      repKeycloakId: restrict ? { in: restrict.subs } : { not: null },
    },
    orderBy: { startedAt: "desc" },
    select: { repKeycloakId: true },
  });

  if (lastConnected?.repKeycloakId) {
    const rep = await prisma.staffProfile.findUnique({
      where: { keycloakId: lastConnected.repKeycloakId },
    });
    if (rep?.isOnline && rep.phone && inScope(rep.role)) {
      return { keycloakId: rep.keycloakId, displayName: rep.displayName, phone: rep.phone };
    }
  }

  return pickAvailableRep(restrict);
}

/**
 * The tag a lead gets when it was opened by a call NOBODY ANSWERED — a
 * missed/voicemail/failed inbound (see MISSED_STATUSES).
 *
 * Deliberately a CUSTOM tag, not a system one: system tags are recomputed
 * from the data on every save (mergeLeadTags), so a rep who removed this one
 * would watch it come straight back. As a custom tag it is written once at
 * creation, registered in the shared tag vocabulary by createEnquiry so it
 * shows up in the picker as a single reusable chip, and can be taken off the
 * card the moment somebody has actually spoken to the caller — which is the
 * whole point of it. It is also therefore not something to key an assignment
 * rule on in the long run, since any rep may clear it.
 */
export const MISSED_CALL_TAG = "missed-call";

/**
 * An inbound call from a number with no existing lead becomes a new one,
 * mirroring the WhatsApp/email auto-capture pattern (see
 * resolveGuestByPhone/resolveGuestId) — except the owner isn't round-robin:
 * whoever actually answered the call is a far better-informed pick, so it's
 * assigned straight to them via createEnquiry's assignedTo override.
 *
 * `missed` tags the card so the board distinguishes "somebody rang and we
 * never picked up" from a real conversation — without it, a missed call and
 * a 20-minute consultation look identical on the lead. See MISSED_CALL_TAG.
 */
export async function createLeadFromCall(
  callUUID: string,
  customerPhone: string,
  repKeycloakId: string | null,
  repName: string | null,
  missed = false,
): Promise<void> {
  try {
    const result = await createEnquiry({
      fullName: customerPhone,
      phone: customerPhone,
      source: "phone",
      note: missed ? "Missed inbound phone call — nobody answered" : "Inbound phone call",
      enquiryTags: missed ? [MISSED_CALL_TAG] : undefined,
      assignedTo: repKeycloakId && repName ? { sub: repKeycloakId, name: repName } : null,
    });
    await prisma.call.update({
      where: { callUUID },
      data: { guestId: result.enquiry.guest.id, enquiryId: result.enquiry.id },
    });
  } catch (err) {
    logger.error({ err, customerPhone, callUUID }, "call auto-enquiry failed; call left unattached");
  }
}
