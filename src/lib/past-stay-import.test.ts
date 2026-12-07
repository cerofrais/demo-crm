import { describe, expect, it } from "vitest";
import {
  findFileDuplicates,
  findFileOverlaps,
  normalizeRoomCode,
  parsePastStayRows,
  parseSheetDate,
  parseSheetTime,
} from "./past-stay-import";

const ROOMS = new Set(["A1", "B5", "D1", "D2"]);
const TODAY = "2026-11-26";

describe("parseSheetDate", () => {
  it("reads ISO and day-first dates", () => {
    expect(parseSheetDate("2026-10-23")).toBe("2026-10-23");
    expect(parseSheetDate("23/10/2026")).toBe("2026-10-23");
    expect(parseSheetDate("23-10-26")).toBe("2026-10-23");
    expect(parseSheetDate("3.4.2026")).toBe("2026-04-03");
  });
  it("reads written months", () => {
    expect(parseSheetDate("23 Oct 2026")).toBe("2026-10-23");
    expect(parseSheetDate("1st November 2026")).toBe("2026-11-01");
    expect(parseSheetDate("5-Aug-26")).toBe("2026-08-05");
  });
  it("reads spreadsheet date cells and serial numbers", () => {
    expect(parseSheetDate(new Date(Date.UTC(2026, 9, 23)))).toBe("2026-10-23");
    expect(parseSheetDate(46318)).toBe("2026-10-23"); // Excel serial
    expect(parseSheetDate("46318")).toBe("2026-10-23");
  });
  it("refuses what it cannot be sure of", () => {
    expect(parseSheetDate("31/02/2026")).toBeNull();
    expect(parseSheetDate("13/13/2026")).toBeNull();
    expect(parseSheetDate("sometime in October")).toBeNull();
    expect(parseSheetDate("")).toBeNull();
    expect(parseSheetDate(12)).toBeNull();
  });
});

describe("parseSheetTime", () => {
  it("reads the usual ways of writing an hour", () => {
    expect(parseSheetTime("9")).toBe("09:00");
    expect(parseSheetTime("9:30")).toBe("09:30");
    expect(parseSheetTime("2:15 pm")).toBe("14:15");
    expect(parseSheetTime("12 am")).toBe("00:00");
    expect(parseSheetTime(0.375)).toBe("09:00");
  });
  it("refuses nonsense", () => {
    expect(parseSheetTime("25:00")).toBeNull();
    expect(parseSheetTime("13 pm")).toBeNull();
    expect(parseSheetTime("morning")).toBeNull();
  });
});

describe("normalizeRoomCode", () => {
  it("accepts how people write a room", () => {
    expect(normalizeRoomCode("b5", ROOMS)).toBe("B5");
    expect(normalizeRoomCode("Room B-5", ROOMS)).toBe("B5");
    expect(normalizeRoomCode(" d 1 ", ROOMS)).toBe("D1");
  });
  it("rejects a room the house doesn't have", () => {
    expect(normalizeRoomCode("Z9", ROOMS)).toBeNull();
    expect(normalizeRoomCode("", ROOMS)).toBeNull();
  });
});

describe("parsePastStayRows", () => {
  const parse = (rows: Record<string, unknown>[]) => parsePastStayRows(rows, ROOMS, { today: TODAY });

  it("reads a tidy sheet", () => {
    const r = parse([
      { Guest: "Nitya Naresh", Mobile: "8978800068", Room: "B5", "Check In": "23/10/2026", "Check Out": "26/10/2026", Companion: "Sai Santosh", Notes: "Premium diet" },
    ]);
    expect(r.problems).toEqual([]);
    expect(r.rows).toEqual([
      {
        line: 2,
        guestName: "Nitya Naresh",
        phone: "+918978800068",
        email: null,
        roomCode: "B5",
        checkInDate: "2026-10-23",
        checkInTime: "09:00",
        checkOutDate: "2026-10-26",
        checkOutTime: "09:00",
        occupancy: "double",
        companionName: "Sai Santosh",
        companionPhone: null,
        note: "Premium diet",
      },
    ]);
  });

  it("is single when nobody shared the room, and honours an explicit occupancy", () => {
    const r = parse([
      { Name: "A", Room: "A1", Arrival: "2026-09-01", Departure: "2026-09-04" },
      { Name: "B", Room: "D1", Arrival: "2026-09-01", Departure: "2026-09-04", Occupancy: "Double" },
    ]);
    expect(r.rows.map((x) => x.occupancy)).toEqual(["single", "double"]);
    expect(r.rows[1].companionName).toBeNull();
  });

  it("reads a Sharing column as a name or as single/double by its value", () => {
    const r = parse([
      { Name: "A", Room: "A1", From: "2026-09-01", To: "2026-09-04", Sharing: "Sai Santosh" },
      { Name: "B", Room: "D1", From: "2026-09-01", To: "2026-09-04", Sharing: "Double" },
      { Name: "C", Room: "D2", From: "2026-09-01", To: "2026-09-04", Sharing: "No" },
    ]);
    expect(r.rows.map((x) => [x.occupancy, x.companionName])).toEqual([
      ["double", "Sai Santosh"],
      ["double", null],
      ["single", null],
    ]);
  });

  it("takes times when the sheet has them, else the 9 am policy", () => {
    const r = parse([
      { Name: "A", Room: "A1", From: "2026-09-01", To: "2026-09-04", "Check in time": "2:15 pm" },
    ]);
    expect(r.rows[0]).toMatchObject({ checkInTime: "14:15", checkOutTime: "14:15" });
  });

  it("reports each unreadable row with its sheet line and carries on", () => {
    const r = parse([
      { Name: "Good", Room: "A1", From: "2026-09-01", To: "2026-09-04" },
      { Name: "", Room: "Z9", From: "soon", To: "2026-09-04" },
      { Name: "Backwards", Room: "A1", From: "2026-09-05", To: "2026-09-02" },
      { Name: "Future", Room: "A1", From: "2026-12-01", To: "2026-12-04" },
    ]);
    expect(r.rows.map((x) => x.line)).toEqual([2]);
    expect(r.problems.map((p) => p.line)).toEqual([3, 4, 5]);
    expect(r.problems[0].problem).toMatch(/no guest name/);
    expect(r.problems[0].problem).toMatch(/unknown room "Z9"/);
    expect(r.problems[0].problem).toMatch(/check-in date "soon"/);
    expect(r.problems[1].problem).toMatch(/not after check-in/);
    expect(r.problems[2].problem).toMatch(/future/);
  });

  it("skips blank rows quietly and lists columns it didn't understand", () => {
    const r = parse([
      { Name: "Good", Room: "A1", From: "2026-09-01", To: "2026-09-04", Mood: "happy" },
      { Name: "", Room: "", From: "", To: "", Mood: "" },
    ]);
    expect(r.rows).toHaveLength(1);
    expect(r.problems).toEqual([]);
    expect(r.ignoredColumns).toEqual(["Mood"]);
  });

  it("flags a phone it cannot read instead of dropping it silently", () => {
    const r = parse([{ Name: "A", Room: "A1", From: "2026-09-01", To: "2026-09-04", Phone: "call office" }]);
    expect(r.problems[0].problem).toMatch(/can't read phone/);
  });
});

describe("file-level checks", () => {
  const sheet = parsePastStayRows(
    [
      { Name: "First", Room: "B5", From: "2026-09-01", To: "2026-09-10" },
      { Name: "Second", Room: "B5", From: "2026-09-08", To: "2026-09-12" },
      { Name: "Next day", Room: "B5", From: "2026-09-12", To: "2026-09-14" },
      { Name: "Other room", Room: "A1", From: "2026-09-08", To: "2026-09-12" },
      { Name: "first", Room: "B5", From: "2026-09-01", To: "2026-09-05" },
    ],
    ROOMS,
    { today: TODAY },
  ).rows;

  it("finds two stays sharing a room at once, but not back-to-back", () => {
    const o = findFileOverlaps(sheet);
    expect(o.map((p) => p.line)).toContain(3);
    expect(o.find((p) => p.line === 4)).toBeUndefined();
    expect(o.find((p) => p.line === 5)).toBeUndefined();
  });

  it("finds the same stay written twice", () => {
    expect(findFileDuplicates(sheet)).toEqual([expect.objectContaining({ line: 6 })]);
  });
});
