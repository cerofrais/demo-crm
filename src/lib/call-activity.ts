/**
 * What an outbound call came to, and how the activity log says it.
 *
 * Pure, so the webhook, the lead's Activity tab and the Activity Log agree on
 * one wording and the cases can be tested without Plivo.
 */
import type { CallStatus } from "@prisma/client";

const IN_FLIGHT = new Set<CallStatus>(["initiated", "ringing", "connected"]);

/**
 * The status to leave on a call when the staff member's leg ends.
 *
 * `previous` carries who had picked up: initiated = nobody yet, ringing = the
 * staff member only (the guest's phone is ringing), connected = the guest too.
 * Plivo reports the STAFF leg as "completed" whenever they had picked up, so
 * its word alone would call a guest who never answered a completed call.
 */
export function outboundFinalStatus(previous: CallStatus | null, plivoState: string | null): CallStatus {
  if (previous && !IN_FLIGHT.has(previous)) return previous;
  if (plivoState === "no-answer") return "no_answer";
  if (plivoState === "failed" || plivoState === "busy") return "failed";
  if (previous === "ringing") return "no_answer";
  if (previous === "initiated") return "failed";
  return "completed";
}

/** The log's wording for a `call_made` row. */
export function callMadeText(metadata: unknown): string {
  const meta = (metadata ?? {}) as { status?: unknown; repAnswered?: unknown; guestAnswered?: unknown };
  // The staff member's own phone never picked up, so the guest was not rung.
  if (meta.repAnswered === false) return "Call not placed — staff phone wasn't answered";
  if (meta.status === "no_answer") return "Call made — no response";
  if (meta.status === "failed") return "Call made — didn't connect";
  // Only said when it was observed: older "completed" rows can include calls
  // the guest never picked up.
  if (meta.guestAnswered === true) return "Call made — answered";
  return "Call made";
}

export interface LoggableCall {
  id: string;
  guestId: string;
  repKeycloakId: string;
  /** When the call was finalized — the webhook writes its log row right then. */
  finishedAt: Date;
}

export interface LoggedRow {
  guestId: string | null;
  actorSub: string;
  createdAt: Date;
  /** Absent on rows written before it was recorded. */
  callId?: string | null;
}

/** How far a row written before `callId` may sit from its call's end. */
const MATCH_WINDOW_MS = 60_000;

/**
 * The calls that have no log row, for filling in the past.
 *
 * A row with a callId speaks for that call. An older row has none, so it is
 * paired with ONE call — the same guest and staff member, nearest end time —
 * and a call that has a row already cannot take another. Pairing one-to-one is
 * what stops two calls made back to back from sharing a single row, which
 * would hide the unanswered one.
 */
export function unloggedCalls<T extends LoggableCall>(calls: T[], rows: LoggedRow[]): T[] {
  const logged = new Set<string>();
  for (const r of rows) if (r.callId) logged.add(r.callId);

  const byPair = new Map<string, T[]>();
  for (const c of calls) {
    const key = `${c.guestId}|${c.repKeycloakId}`;
    const list = byPair.get(key);
    if (list) list.push(c);
    else byPair.set(key, [c]);
  }

  // Closest pairs first, so a row goes to its own call and not to a neighbour.
  const candidates: { row: number; callId: string; gap: number }[] = [];
  rows.forEach((r, i) => {
    if (r.callId || !r.guestId) return;
    for (const c of byPair.get(`${r.guestId}|${r.actorSub}`) ?? []) {
      const gap = Math.abs(r.createdAt.getTime() - c.finishedAt.getTime());
      if (gap <= MATCH_WINDOW_MS) candidates.push({ row: i, callId: c.id, gap });
    }
  });
  candidates.sort((a, b) => a.gap - b.gap);
  const used = new Set<number>();
  for (const m of candidates) {
    if (used.has(m.row) || logged.has(m.callId)) continue;
    used.add(m.row);
    logged.add(m.callId);
  }

  return calls.filter((c) => !logged.has(c.id));
}
