import { describe, expect, it } from "vitest";
import { fromIst } from "./stay-billing";
import { type StayTimes, bookedFor, pendingArrivals, planCheckIn, planCheckOut, planCorrection, roomPeriod } from "./stay-times";

const at = (day: string, time = "10:00") => fromIst(`2026-12-${day}`, time);
const NOW = at("10", "12:00");

/** A shared room: the second guest from the 1st to the 7th, the first from the 3rd to the 5th. */
function shared(over: Partial<StayTimes> = {}): StayTimes {
  return {
    status: "booked",
    occupancy: "double",
    ...roomPeriod({ checkIn: at("03"), checkOut: at("05") }, { checkIn: at("01"), checkOut: at("07") }),
    guestArrivedAt: null,
    guestLeftAt: null,
    companionArrivedAt: null,
    companionLeftAt: null,
    checkedInAt: null,
    ...over,
  };
}

/** The stay as it stands after a plan is saved. */
function after(s: StayTimes, plan: ReturnType<typeof planCheckIn>): StayTimes {
  if (!plan.ok) throw new Error(plan.error);
  return { ...s, ...plan.data };
}

describe("roomPeriod", () => {
  it("holds the room from the first arrival to the last departure", () => {
    const s = shared();
    expect([s.checkIn, s.checkOut]).toEqual([at("01"), at("07")]);
    expect(bookedFor(s, "guest")).toEqual({ checkIn: at("03"), checkOut: at("05") });
    expect(bookedFor(s, "companion")).toEqual({ checkIn: at("01"), checkOut: at("07") });
  });

  it("keeps nothing of a person's own when both share the dates", () => {
    const p = roomPeriod({ checkIn: at("01"), checkOut: at("03") }, { checkIn: at("01"), checkOut: at("03") });
    expect([p.guestCheckIn, p.guestCheckOut, p.companionCheckIn, p.companionCheckOut]).toEqual([null, null, null, null]);
  });
});

describe("checking in and out", () => {
  it("checks in one person at a time", () => {
    const first = after(shared(), planCheckIn(shared(), ["companion"], at("01", "17:30"), NOW));
    expect(first).toMatchObject({ status: "checked_in", companionArrivedAt: at("01", "17:30"), guestArrivedAt: null, checkedInAt: at("01", "17:30") });
    expect(pendingArrivals(first)).toEqual([at("03")]);
    const both = after(first, planCheckIn(first, undefined, at("03", "19:00"), NOW));
    expect(both).toMatchObject({ guestArrivedAt: at("03", "19:00"), checkedInAt: at("01", "17:30") });
  });

  it("checks in everybody still expected when nobody is named", () => {
    const plan = planCheckIn(shared(), undefined, at("03"), NOW);
    expect(plan.ok && plan.who).toEqual(["guest", "companion"]);
  });

  it("refuses a second check-in and a time still to come", () => {
    const inside = after(shared(), planCheckIn(shared(), ["guest"], at("03"), NOW));
    expect(planCheckIn(inside, ["guest"], at("04"), NOW).ok).toBe(false);
    expect(planCheckIn(shared(), undefined, at("11"), NOW).ok).toBe(false);
  });

  it("stays open until the last person has left", () => {
    const inside = after(shared(), planCheckIn(shared(), undefined, at("03"), NOW));
    const one = after(inside, planCheckOut(inside, ["guest"], at("05", "08:00"), NOW));
    expect(one).toMatchObject({ status: "checked_in", guestLeftAt: at("05", "08:00") });
    expect(planCheckOut(one, undefined, at("07", "11:15"), NOW)).toMatchObject({
      ok: true,
      who: ["companion"],
      data: { status: "checked_out", checkedOutAt: at("07", "11:15") },
    });
  });

  it("stays open for somebody booked to arrive later", () => {
    const early = after(shared(), planCheckIn(shared(), ["companion"], at("01"), NOW));
    expect(after(early, planCheckOut(early, undefined, at("02"), NOW)).status).toBe("checked_in");
  });

  it("closes when the other person was due and never came", () => {
    const one = after(shared(), planCheckIn(shared(), ["companion"], at("01"), NOW));
    expect(after(one, planCheckOut(one, undefined, at("07"), NOW)).status).toBe("checked_out");
  });

  it("will not check out before the arrival", () => {
    const inside = after(shared(), planCheckIn(shared(), undefined, at("03"), NOW));
    expect(planCheckOut(inside, undefined, at("02"), NOW).ok).toBe(false);
  });
});

describe("correcting actual times", () => {
  const inside = () => after(shared(), planCheckIn(shared(), undefined, at("04", "01:30"), NOW));

  it("moves a recorded arrival and the stay's with it", () => {
    expect(planCorrection(inside(), { guestArrivedAt: at("03", "10:30"), companionArrivedAt: at("01", "17:30") }, NOW)).toMatchObject({
      ok: true,
      data: { status: "checked_in", checkedInAt: at("01", "17:30"), checkedOutAt: null },
    });
  });

  it("cannot check anybody out", () => {
    expect(planCorrection(inside(), { guestLeftAt: at("05") }, NOW).ok).toBe(false);
  });

  it("keeps a finished stay finished", () => {
    const done = after(inside(), planCheckOut(inside(), undefined, at("07"), NOW));
    expect(planCorrection(done, { companionLeftAt: at("08") }, NOW)).toMatchObject({ ok: true, data: { status: "checked_out", checkedOutAt: at("08") } });
    expect(planCorrection(done, { guestLeftAt: at("02") }, NOW).ok).toBe(false);
  });
});
