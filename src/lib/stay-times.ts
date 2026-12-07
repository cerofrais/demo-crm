/**
 * Who in a room is booked for when, and when they really came and went.
 * Client-safe.
 *
 * A stay's checkIn/checkOut are the room's booked period — first arrival to
 * last departure — which is what the room is held and billed for. Each person
 * may have booked times of their own inside it, and has actual times of their
 * own once checked in or out.
 */

export type Who = "guest" | "companion";

export interface Period {
  checkIn: Date;
  checkOut: Date;
}

export interface StayTimes extends Period {
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  occupancy: "single" | "double";
  guestCheckIn: Date | null;
  guestCheckOut: Date | null;
  companionCheckIn: Date | null;
  companionCheckOut: Date | null;
  guestArrivedAt: Date | null;
  guestLeftAt: Date | null;
  companionArrivedAt: Date | null;
  companionLeftAt: Date | null;
  checkedInAt: Date | null;
}

export const peopleOf = (s: Pick<StayTimes, "occupancy">): Who[] => (s.occupancy === "double" ? ["guest", "companion"] : ["guest"]);

/** The times booked for one person. */
export function bookedFor(
  s: Period & Partial<Pick<StayTimes, "guestCheckIn" | "guestCheckOut" | "companionCheckIn" | "companionCheckOut">>,
  who: Who,
): Period {
  return {
    checkIn: (who === "guest" ? s.guestCheckIn : s.companionCheckIn) ?? s.checkIn,
    checkOut: (who === "guest" ? s.guestCheckOut : s.companionCheckOut) ?? s.checkOut,
  };
}

export const arrivedAt = (s: StayTimes, who: Who) => (who === "guest" ? s.guestArrivedAt : s.companionArrivedAt);
export const leftAt = (s: StayTimes, who: Who) => (who === "guest" ? s.guestLeftAt : s.companionLeftAt);

const earliest = (dates: Date[]) => new Date(Math.min(...dates.map((d) => d.getTime())));
const latest = (dates: Date[]) => new Date(Math.max(...dates.map((d) => d.getTime())));
const own = (d: Date, room: Date) => (d.getTime() === room.getTime() ? null : d);

/** The room's period for the people in it, and what each person keeps of their own. */
export function roomPeriod(guest: Period, companion: Period | null) {
  const checkIn = companion ? earliest([guest.checkIn, companion.checkIn]) : guest.checkIn;
  const checkOut = companion ? latest([guest.checkOut, companion.checkOut]) : guest.checkOut;
  return {
    checkIn,
    checkOut,
    guestCheckIn: own(guest.checkIn, checkIn),
    guestCheckOut: own(guest.checkOut, checkOut),
    companionCheckIn: companion ? own(companion.checkIn, checkIn) : null,
    companionCheckOut: companion ? own(companion.checkOut, checkOut) : null,
  };
}

/** The booked arrivals of those not yet checked in, on a stay that is still open. */
export function pendingArrivals(s: StayTimes): Date[] {
  if (s.status !== "booked" && s.status !== "checked_in") return [];
  return peopleOf(s)
    .filter((who) => !arrivedAt(s, who))
    .map((who) => bookedFor(s, who).checkIn);
}

// ── check in, check out, correct ──────────────────────────────────────────

export type ActualTimes = Partial<Pick<StayTimes, "guestArrivedAt" | "guestLeftAt" | "companionArrivedAt" | "companionLeftAt">>;

export type TimesPlan =
  | { ok: false; error: string }
  | {
      ok: true;
      data: ActualTimes & { status: StayTimes["status"]; checkedInAt: Date | null; checkedOutAt: Date | null };
      who: Who[];
    };

/** A clock a few minutes out is not a time in the future. */
const SLACK_MS = 5 * 60_000;
const future = (at: Date, now: Date) => at.getTime() > now.getTime() + SLACK_MS;
const fail = (error: string): TimesPlan => ({ ok: false, error });

/** The stay's own columns, worked out from the people's. */
function settle(s: StayTimes, times: ActualTimes, who: Who[]): TimesPlan {
  const after: StayTimes = { ...s, ...times };
  const people = peopleOf(after);
  const arrivals = people.map((p) => arrivedAt(after, p)).filter((d): d is Date => !!d);
  const departures = people.map((p) => leftAt(after, p)).filter((d): d is Date => !!d);
  if (!arrivals.length) return fail("Nobody has been checked in on this stay.");
  const last = departures.length ? latest(departures) : null;
  const inside = people.some((p) => arrivedAt(after, p) && !leftAt(after, p));
  // Somebody booked to arrive after the last departure keeps the stay open;
  // somebody who was due before it and never came does not.
  const toCome = !!last && people.some((p) => !arrivedAt(after, p) && bookedFor(after, p).checkIn.getTime() > last.getTime());
  const over = !inside && !toCome;
  return {
    ok: true,
    who,
    data: { ...times, status: over ? "checked_out" : "checked_in", checkedInAt: earliest(arrivals), checkedOutAt: over ? last : null },
  };
}

export function planCheckIn(s: StayTimes, chosen: Who[] | undefined, at: Date, now: Date = new Date()): TimesPlan {
  if (s.status !== "booked" && s.status !== "checked_in") return fail("Only an open booking can be checked in.");
  const waiting = peopleOf(s).filter((p) => !arrivedAt(s, p));
  const who = chosen?.length ? [...new Set(chosen)] : waiting;
  if (!who.length || who.some((p) => !waiting.includes(p))) return fail("That guest is already checked in.");
  if (future(at, now)) return fail("The check-in time can't be in the future.");
  const times: ActualTimes = {};
  for (const p of who) times[p === "guest" ? "guestArrivedAt" : "companionArrivedAt"] = at;
  return settle(s, times, who);
}

export function planCheckOut(s: StayTimes, chosen: Who[] | undefined, at: Date, now: Date = new Date()): TimesPlan {
  if (s.status !== "checked_in") return fail("Only a checked-in stay can be checked out.");
  const inside = peopleOf(s).filter((p) => arrivedAt(s, p) && !leftAt(s, p));
  const who = chosen?.length ? [...new Set(chosen)] : inside;
  if (!who.length || who.some((p) => !inside.includes(p))) return fail("Only a guest who is checked in can be checked out.");
  if (future(at, now)) return fail("The check-out time can't be in the future.");
  if (who.some((p) => at < arrivedAt(s, p)!)) return fail("Check-out can't be before the actual check-in.");
  const times: ActualTimes = {};
  for (const p of who) times[p === "guest" ? "guestLeftAt" : "companionLeftAt"] = at;
  return settle(s, times, who);
}

/** Putting right a time already recorded. It cannot check anybody in or out. */
export function planCorrection(s: StayTimes, changes: ActualTimes, now: Date = new Date()): TimesPlan {
  if (s.status !== "checked_in" && s.status !== "checked_out") return fail("There are no actual times on this stay to correct.");
  const times: ActualTimes = {};
  const who = new Set<Who>();
  for (const [key, at] of Object.entries(changes) as [keyof ActualTimes, Date | null | undefined][]) {
    if (!at) continue;
    const person: Who = key.startsWith("guest") ? "guest" : "companion";
    const current = s[key];
    if (!current || !peopleOf(s).includes(person)) return fail("Only a time already recorded can be corrected.");
    if (current.getTime() === at.getTime()) continue;
    if (future(at, now)) return fail("An actual time can't be in the future.");
    times[key] = at;
    who.add(person);
  }
  if (!who.size) return fail("Nothing was changed.");
  const after = { ...s, ...times };
  if (peopleOf(after).some((p) => leftAt(after, p) && leftAt(after, p)! < arrivedAt(after, p)!)) {
    return fail("Check-out can't be before the actual check-in.");
  }
  const plan = settle(s, times, [...who]);
  // A correction never reopens or closes a stay.
  if (plan.ok) {
    plan.data.status = s.status;
    if (s.status === "checked_out") {
      const departures = peopleOf(after).map((p) => leftAt(after, p)).filter((d): d is Date => !!d);
      plan.data.checkedOutAt = departures.length ? latest(departures) : null;
    } else plan.data.checkedOutAt = null;
  }
  return plan;
}
