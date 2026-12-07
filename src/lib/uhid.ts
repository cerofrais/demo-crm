/**
 * The guest's permanent health ID: "TREH-YYYYMM" + a six-digit number.
 *
 *   TREH-202612000001 — Trē Hyderabad, arrived December 2026, guest no. 1
 *
 * The month is the guest's ARRIVAL month (India time). The number is one
 * running series for the property: it never restarts, so the six digits alone
 * tell two guests apart.
 *
 * Issued on arrival and never before — a pre-arrival form is not an arrival.
 * A guest keeps the first UHID they are given through every later visit, and
 * the app never reissues one. An Administrator can correct a wrong one
 * (changeUhid); the change is recorded, since the old number may already be on
 * paper.
 */
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { logger } from "./logger";

export const UHID_PROPERTY = "TREH";
const COUNTER_KEY = `uhid:${UHID_PROPERTY}`;
const IST_OFFSET_MS = 5.5 * 3_600_000;
const MAX_SEQUENCE = 999_999;

export const UHID_PATTERN = /^TREH-\d{4}(0[1-9]|1[0-2])\d{6}$/;

const istDate = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

export function formatUhid(arrivedAt: Date, sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > MAX_SEQUENCE) {
    throw new Error(`UHID sequence ${sequence} is outside 1–${MAX_SEQUENCE}`);
  }
  const day = istDate(arrivedAt);
  return `${UHID_PROPERTY}-${day.slice(0, 4)}${day.slice(5, 7)}${String(sequence).padStart(6, "0")}`;
}

/** True when `arrivedAt` is on a later India-time day than `now`: not arrived yet. */
export function isFutureArrival(arrivedAt: Date, now = new Date()): boolean {
  return istDate(arrivedAt) > istDate(now);
}

export interface UhidActor {
  sub: string;
  role: string;
  name: string;
}

/**
 * Give a guest their UHID, or return the one they already have.
 *
 * The guest row is locked first, so two check-ins at once cannot give one
 * person two numbers, and the counter moves in the same transaction, so a
 * failure does not leave a number half-used.
 */
export async function issueUhid(guestId: string, arrivedAt: Date, actor: UhidActor): Promise<{ uhid: string; issued: boolean }> {
  if (isFutureArrival(arrivedAt)) {
    throw new ApiError("NOT_ARRIVED", "A UHID is issued once the guest has arrived — that date is in the future.", 400);
  }
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ uhid: string | null }[]>`SELECT "uhid" FROM "Guest" WHERE "id" = ${guestId} FOR UPDATE`;
    if (!rows.length) throw new ApiError("NOT_FOUND", "Guest not found", 404);
    if (rows[0].uhid) return { uhid: rows[0].uhid, issued: false };

    const counter = await tx.idCounter.upsert({
      where: { key: COUNTER_KEY },
      create: { key: COUNTER_KEY, value: 1 },
      update: { value: { increment: 1 } },
    });
    const uhid = formatUhid(arrivedAt, counter.value);
    await tx.guest.update({ where: { id: guestId }, data: { uhid }, select: { id: true } });
    await tx.activity.create({
      data: {
        guestId,
        actorSub: actor.sub,
        actorRole: actor.role,
        actorName: actor.name,
        actionType: "uhid_issued",
        metadata: { uhid, arrivedOn: istDate(arrivedAt) },
      },
    });
    return { uhid, issued: true };
  });
}

const sequenceOf = (uhid: string) => uhid.slice(-6);

/**
 * Correct a guest's UHID.
 *
 * The six-digit number must stay one guest's alone, whatever month sits in
 * front of it, and automatic numbering must never run into a number typed in
 * here: the counter is moved up to it. A number ahead of the series needs
 * `confirmAhead`, because a typo there would silently use up every number below.
 */
export async function changeUhid(
  guestId: string,
  next: string,
  actor: UhidActor,
  opts: { confirmAhead?: boolean } = {},
): Promise<{ uhid: string; changed: boolean }> {
  const uhid = next.trim().toUpperCase();
  const sequence = Number(sequenceOf(uhid));
  if (!UHID_PATTERN.test(uhid) || sequence < 1) {
    throw new ApiError(
      "BAD_UHID",
      "A UHID looks like TREH-202612000001: TREH-, the arrival year and month, then a six-digit number.",
      400,
    );
  }
  return prisma.$transaction(async (tx) => {
    // Guest first, then the counter: the same order as issueUhid, so the two cannot deadlock.
    const rows = await tx.$queryRaw<{ uhid: string | null }[]>`SELECT "uhid" FROM "Guest" WHERE "id" = ${guestId} FOR UPDATE`;
    if (!rows.length) throw new ApiError("NOT_FOUND", "Guest not found", 404);
    const previous = rows[0].uhid;
    if (!previous) throw new ApiError("NO_UHID", "This guest has no UHID yet. Issue one first, then correct it.", 409);
    if (previous === uhid) return { uhid, changed: false };

    // Adding nothing still locks the counter, so no number is issued while this runs.
    const counter = await tx.idCounter.upsert({
      where: { key: COUNTER_KEY },
      create: { key: COUNTER_KEY, value: 0 },
      update: { value: { increment: 0 } },
    });
    // Deleted guests count too: their number is still theirs.
    const holder = await tx.guest.findFirst({
      where: { id: { not: guestId }, uhid: { endsWith: sequenceOf(uhid) } },
      select: { fullName: true, uhid: true },
    });
    if (holder) {
      throw new ApiError("UHID_TAKEN", `That number already belongs to ${holder.fullName} (${holder.uhid}).`, 409);
    }
    if (sequence > counter.value) {
      if (!opts.confirmAhead) {
        throw new ApiError(
          "CONFIRM_REQUIRED",
          `Number ${sequence} is ahead of the series, which has reached ${counter.value}. New UHIDs would continue from ${sequence + 1}.`,
          409,
        );
      }
      await tx.idCounter.update({ where: { key: COUNTER_KEY }, data: { value: sequence } });
    }
    await tx.guest.update({ where: { id: guestId }, data: { uhid }, select: { id: true } });
    await tx.activity.create({
      data: {
        guestId,
        actorSub: actor.sub,
        actorRole: actor.role,
        actorName: actor.name,
        actionType: "uhid_changed",
        metadata: { from: previous, uhid },
      },
    });
    return { uhid, changed: true };
  });
}

/**
 * Issue UHIDs to whoever has just arrived. Never throws: a check-in must not
 * fail because an ID could not be written — it can be issued afterwards.
 */
export async function issueUhidsOnArrival(
  guestIds: (string | null | undefined)[],
  arrivedAt: Date,
  actor: UhidActor,
): Promise<void> {
  for (const guestId of new Set(guestIds.filter((id): id is string => !!id))) {
    await issueUhid(guestId, arrivedAt, actor).catch((err) =>
      logger.error({ err, guestId }, "uhid: could not issue on arrival"),
    );
  }
}
