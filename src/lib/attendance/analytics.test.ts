import { describe, expect, it } from "vitest";
import {
  clockFromMinutes, dailyBreakdown, daysInMonth, monthlySeries, parseMetric, personStats, topBy,
  type DayFacts, type PersonDay,
} from "./analytics";

const f = (date: string, status: DayFacts["status"], over: Partial<DayFacts> = {}): DayFacts => ({
  date, status, late: false, earlyOut: false, ...over,
});

describe("dailyBreakdown", () => {
  it("splits at-work people into on time and late, and counts the rest by kind", () => {
    const b = dailyBreakdown([
      { status: "present", late: false },
      { status: "present", late: true },
      { status: "half_day", late: false },
      { status: "absent", late: false },
      { status: "weekly_off", late: false },
      { status: "on_leave", late: false },
      { status: "holiday", late: false },
    ]);
    expect(b).toMatchObject({ total: 7, onTime: 2, late: 1, absent: 1, weekOff: 1, onLeave: 1, holiday: 1, noRecord: 0 });
  });

  it("counts a person with no row, or an unreadable status, as no record — not absent", () => {
    const b = dailyBreakdown([null, { status: "unknown", late: false }]);
    expect(b).toMatchObject({ noRecord: 2, absent: 0 });
  });
});

describe("monthlySeries", () => {
  const days = [
    f("2026-10-01", "present", { late: true }),
    f("2026-10-01", "present", { earlyOut: true }),
    f("2026-10-01", "absent"),
    f("2026-10-03", "weekly_off"),
    f("2026-09-30", "present"), // another month — ignored
  ];
  const s = monthlySeries(days, "2026-10");

  it("has a point for every day of the month", () => {
    expect(s).toHaveLength(31);
    expect(monthlySeries([], "2026-02")).toHaveLength(28);
    expect(daysInMonth("2028-02")).toBe(29);
  });

  it("tallies each metric per day", () => {
    expect(s[0]).toMatchObject({ day: 1, present: 2, absent: 1, late: 1, earlyOut: 1, recorded: 3 });
    expect(s[2]).toMatchObject({ weekOff: 1, present: 0, recorded: 1 });
  });

  it("leaves a day with no rows unrecorded rather than zero-people-came", () => {
    expect(s[1].recorded).toBe(0);
  });

  it("ignores rows from other months", () => {
    expect(s.reduce((n, p) => n + p.recorded, 0)).toBe(4);
  });
});

describe("personStats", () => {
  const d = (date: string, status: PersonDay["status"], over: Partial<PersonDay> = {}): PersonDay => ({
    date, status, late: false, earlyOut: false, inMinutes: null, outMinutes: null, workedMinutes: null,
    overtimeMinutes: null, workedOnOffDay: false, noPunchRecord: false, ...over,
  });
  const month = [
    d("2026-10-01", "present", { late: true, inMinutes: 9 * 60 + 30, outMinutes: 18 * 60, workedMinutes: 510, overtimeMinutes: 30 }),
    d("2026-10-02", "present", { inMinutes: 9 * 60, outMinutes: 18 * 60 + 30, workedMinutes: 570, earlyOut: true }),
    d("2026-10-03", "absent"),
    d("2026-10-04", "weekly_off"),
    d("2026-10-05", "holiday"),
    d("2026-10-06", "on_leave"),
    d("2026-10-07", "present", { workedOnOffDay: true, inMinutes: 10 * 60, outMinutes: 15 * 60, workedMinutes: 300 }),
  ];
  const s = personStats(month);

  it("counts each kind of day", () => {
    expect(s).toMatchObject({ recorded: 7, present: 3, absent: 1, late: 1, earlyOut: 1, weekOff: 1, holiday: 1, onLeave: 1 });
  });

  it("leaves week offs and holidays out of the working days", () => {
    // 7 recorded − week off − holiday − the day worked on an off day = 4.
    expect(s.workingDays).toBe(4);
    expect(s.presentOnWorkingDays).toBe(2);
    expect(s.attendancePct).toBe(50);
  });

  it("keeps a day worked on a week off out of the percentage but counts it present", () => {
    expect(s.workedOnOffDays).toBe(1);
    expect(s.present).toBe(3);
  });

  it("keeps leave in the denominator — the person was due, and not at work", () => {
    expect(personStats([d("2026-10-01", "present"), d("2026-10-02", "on_leave")]).attendancePct).toBe(50);
  });

  it("averages punches and sums hours", () => {
    expect(clockFromMinutes(s.avgInMinutes)).toBe("09:30");
    expect(clockFromMinutes(s.avgOutMinutes)).toBe("17:10");
    expect(s.workedMinutes).toBe(510 + 570 + 300);
    expect(s.overtimeMinutes).toBe(30);
  });

  it("gives no percentage when there is nothing to divide", () => {
    expect(personStats([]).attendancePct).toBeNull();
    expect(personStats([d("2026-10-04", "weekly_off")]).attendancePct).toBeNull();
    expect(clockFromMinutes(null)).toBeNull();
  });

  it("recognises a month that is only the no-punch placeholder", () => {
    expect(personStats([d("2026-10-01", "absent", { noPunchRecord: true })]).noPunchRecordOnly).toBe(true);
    expect(personStats([d("2026-10-01", "absent", { noPunchRecord: true }), d("2026-10-02", "present")]).noPunchRecordOnly).toBe(false);
    expect(personStats([]).noPunchRecordOnly).toBe(false);
  });
});

describe("topBy", () => {
  const people = [
    { empCode: "1", name: "Zoya", days: [{ status: "present", late: true }, { status: "present", late: true }] },
    { empCode: "2", name: "Asha", days: [{ status: "present", late: true }, { status: "present", late: true }] },
    { empCode: "3", name: "Mira", days: [{ status: "present", late: false }] },
    { empCode: "4", name: "Ben", days: [{ status: "present", late: true }] },
  ] as Parameters<typeof topBy>[0];

  it("ranks by count, breaks ties by name, and drops people with none", () => {
    expect(topBy(people, (d) => d.late).map((r) => [r.name, r.count])).toEqual([["Asha", 2], ["Zoya", 2], ["Ben", 1]]);
  });

  it("caps the list", () => {
    expect(topBy(people, (d) => d.late, 2)).toHaveLength(2);
  });
});

describe("parseMetric", () => {
  it("accepts the known metrics and falls back to present", () => {
    expect(parseMetric("late")).toBe("late");
    expect(parseMetric("earlyOut")).toBe("earlyOut");
    expect(parseMetric("nonsense")).toBe("present");
    expect(parseMetric(undefined)).toBe("present");
  });
});
