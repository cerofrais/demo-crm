import { describe, expect, it } from "vitest";
import { fromIst, inMovement } from "./stay-billing";
import { SHEET_HEADER, actualLabel, movementSheet, sheetCells } from "./stay-movement";
import type { StayDTO, StayPersonDTO } from "./stays";
import { can } from "./rbac";

const at = (day: string, time = "10:00") => fromIst(`2026-12-${day}`, time).toISOString();
const NOW = new Date(at("04", "11:00"));

const person = (over: Partial<StayPersonDTO>): StayPersonDTO => ({
  who: "guest", guestId: "g", name: "MR ZZ ONE", gender: null, checkIn: at("02"), checkOut: at("06"), nights: 4, arrivedAt: null, leftAt: null, ...over,
});
const stay = (id: string, people: StayPersonDTO[], over: Partial<StayDTO> = {}) =>
  ({ id, status: "booked", recordOnly: false, roomCode: "A1", roomCategory: "executive", reference: "Direct", tentative: false, pickupMode: "self", dropMode: "self", people, ...over }) as StayDTO;
const names = (stays: StayDTO[]) => Object.fromEntries(movementSheet(stays, NOW).map((s) => [s.key, s.rows.map((r) => r.name)]));

describe("movementSheet", () => {
  it("lists each person of a shared room by where they stand", () => {
    const s = stay("s1", [
      person({ name: "MR ZZ LATER", checkIn: at("08") }),
      person({ who: "companion", name: "MRS ZZ HERE", arrivedAt: at("02", "17:30") }),
    ], { status: "checked_in" });
    expect(names([s])).toEqual({ inHouse: ["MRS ZZ HERE"], due: [], tomorrow: [], upcoming: ["MR ZZ LATER"] });
  });

  it("separates the overdue, tomorrow's and later arrivals, and drops those who left", () => {
    expect(
      names([
        stay("s1", [person({ name: "due", checkIn: at("04", "18:00") })]),
        stay("s2", [person({ name: "next", checkIn: at("05") })]),
        stay("s3", [person({ name: "after", checkIn: at("06") })]),
        stay("s4", [person({ name: "gone", arrivedAt: at("02"), leftAt: at("03") })], { status: "checked_in" }),
        stay("s5", [person({ name: "cancelled" })], { status: "cancelled" }),
      ]),
    ).toEqual({ inHouse: [], due: ["due"], tomorrow: ["next"], upcoming: ["after"] });
  });

  it("keeps two sharing a room together, first guest first", () => {
    const rows = movementSheet(
      [
        stay("b", [person({ name: "b1", arrivedAt: at("02") })], { status: "checked_in", roomCode: "B1" }),
        stay("a", [person({ name: "a1", arrivedAt: at("02") }), person({ who: "companion", name: "a2", arrivedAt: at("02") })], { status: "checked_in" }),
      ],
      NOW,
    )[0].rows.map((r) => r.name);
    expect(rows).toEqual(["a1", "a2", "b1"]);
  });

  it("writes a line of the sheet", () => {
    const [row] = movementSheet(
      [stay("s", [person({ name: "MRS ZZ", arrivedAt: at("02", "10:25") })], { status: "checked_in", pickupMode: "tre", tentative: true })],
      NOW,
    )[0].rows;
    const cells = sheetCells(row, 0);
    expect(cells).toHaveLength(SHEET_HEADER.length);
    expect(cells).toEqual([1, "MRS ZZ", "Direct", "Executive", "TENTATIVE", "A1", "", 1, "2026-12-02", "10:00", "10:25", "2026-12-06", "10:00", "", 4, "TRE in · SELF out"]);
  });

  it("dates an actual time that fell on another day", () => {
    expect(actualLabel(at("03", "01:30"), at("02"))).toBe("03/12 01:30");
  });
});

describe("arrivals with a second guest still to come", () => {
  it("counts a checked-in stay whose other guest arrives tomorrow", () => {
    const s = { status: "checked_in" as const, checkIn: new Date(at("02")), tentative: false, pending: [new Date(at("05"))] };
    expect(inMovement("tomorrow", s, NOW)).toBe(true);
    expect(inMovement("today", s, NOW)).toBe(false);
  });
});

describe("rooms for the front desk and sales", () => {
  it.each(["RECEPTION", "SALES"] as const)("%s sees and manages rooms, not the billing details", (role) => {
    expect(can([role], "rooms.view") && can([role], "rooms.manage")).toBe(true);
    expect(can([role], "rooms.settings")).toBe(false);
  });
});
