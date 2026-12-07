import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseDailyReport, toDayRecord, type ReportDay } from "./report-parse";
import { daysBetween, lastDaysBefore } from "./history";
import type { Grid } from "./xlsx";

const HEAD = ["Empcode", "Name", "Shift", "INTime", "Late In", "Erl Out", "OUTTime", "Work+OT", "Over Time", "Status", "Remark"];
const person = (code: string, name: string, over: Partial<Record<number, string>> = {}): string[] => {
  const r = [code, name, "8", "09:31", "00:01", "00:00", "18:49", "09:18", "00:18", "P", "LT-OT"];
  for (const [i, v] of Object.entries(over)) r[Number(i)] = v as string;
  return r;
};
const ABSENT: Partial<Record<number, string>> = { 3: "--:--", 6: "--:--", 7: "00:00", 8: "00:00", 9: "A", 10: "--" };
/** The sheet as the portal writes it: a blank first column on every row. */
const row = (cells: string[]): string[] => ["", ...cells];
const dept = (name: string, p: number, a: number, people: string[][]): Grid => [
  row(["Dept. Name", name, `     Total Present :-      ${p}       Total Absent :-    ${a}       Total Late In :-   1      Total Half Day :-   0`]),
  row(HEAD),
  ...people.map(row),
];
const sheet = (date: string, ...depts: Grid[]): Grid => [
  row(["Daily Performance Report", "", "", "", "Date :-", date]),
  row(["Tre wellness"]),
  ...depts.flat(),
];

describe("parseDailyReport", () => {
  const grid = sheet(
    "04/12/2026",
    dept("Front Office", 1, 1, [person("0016", "Prasanna Lakshmi"), person("0053", "Begari Prashanth", ABSENT)]),
    dept("Garden", 1, 0, [person("0073", "Aravind", { 3: "07:01", 6: "16:09", 10: "LT" })]),
  );

  it("reads the date the sheet says it is for", () => {
    expect(parseDailyReport(grid).date).toBe("2026-12-04");
  });

  it("reads one row per person with the department and name", () => {
    expect(parseDailyReport(grid).employees.map((e) => [e.empCode, e.name, e.department])).toEqual([
      ["0016", "Prasanna Lakshmi", "Front Office"],
      ["0053", "Begari Prashanth", "Front Office"],
      ["0073", "Aravind", "Garden"],
    ]);
  });

  // The Monthly Report gave Aravind the doctor's 09:31–18:34; this must give
  // each person exactly the cells on their own row.
  it("gives each person their own punches", () => {
    const [a, , c] = parseDailyReport(grid).employees;
    expect(a.day).toMatchObject({ inTime: "09:31", outTime: "18:49", workedMinutes: 558, overtimeMinutes: 18, rawStatus: "P", remark: "LT-OT", shift: "8" });
    expect(c.day).toMatchObject({ inTime: "07:01", outTime: "16:09", remark: "LT" });
  });

  it("keeps the leading zeros on the code", () => {
    expect(parseDailyReport(grid).employees[0].empCode).toBe("0016");
  });

  it("treats --:-- as no punch and -- as no remark", () => {
    const d = parseDailyReport(grid).employees[1].day;
    expect(d.inTime).toBeNull();
    expect(d.outTime).toBeNull();
    expect(d.remark).toBeNull();
    expect(d.rawStatus).toBe("A");
  });

  it("finds columns by their header, wherever they sit", () => {
    const swapped: Grid = [
      row(["Daily Performance Report", "Date :-", "05/12/2026"]),
      row(["Dept. Name", "Garden", "Total Present :- 1  Total Absent :- 0"]),
      row(["Empcode", "Name", "Status", "OUTTime", "INTime"]),
      row(["0073", "Aravind", "P", "16:14", "07:10"]),
    ];
    const [e] = parseDailyReport(swapped).employees;
    expect(e.day).toMatchObject({ inTime: "07:10", outTime: "16:14", rawStatus: "P" });
  });

  // TeamOffice prints a few people twice, identically.
  it("returns one row per person when the sheet prints somebody twice", () => {
    const dup = sheet(
      "04/12/2026",
      dept("Housekeeping", 2, 0, [person("0017", "Gopal Mallik"), person("0017", "Gopal Mallik"), person("0025", "Mahesh")]),
    );
    const read = parseDailyReport(dup);
    expect(read.employees.map((e) => e.empCode)).toEqual(["0017", "0025"]);
    expect(read.summaryMismatches).toEqual([]);
  });

  it("keeps the row with the punch when the two copies differ", () => {
    const e = parseDailyReport(
      sheet("04/12/2026", dept("Garden", 1, 1, [person("0040", "X", ABSENT), person("0040", "X", { 3: "07:03", 6: "15:01" })])),
    ).employees;
    expect(e).toHaveLength(1);
    expect(e[0].day.inTime).toBe("07:03");
  });

  it("flags a department whose own totals disagree with its rows", () => {
    const bad = sheet("04/12/2026", dept("Garden", 5, 0, [person("0073", "Aravind")]));
    expect(parseDailyReport(bad).summaryMismatches).toEqual(["Garden"]);
  });

  it("reads week off and absent as printed", () => {
    const e = parseDailyReport(
      sheet("04/12/2026", dept("Garden", 0, 0, [person("0001", "W", { ...ABSENT, 9: "WO" })])),
    ).employees;
    expect(e[0].day.rawStatus).toBe("WO");
  });

  it("returns nothing for an empty sheet", () => {
    expect(parseDailyReport([])).toMatchObject({ date: null, employees: [] });
  });
});

describe("toDayRecord", () => {
  const d = (over: Partial<ReportDay>): ReportDay => ({
    date: "2026-10-01", shift: "1", inTime: "09:29", outTime: "18:25", workedMinutes: 540, overtimeMinutes: 0,
    lessMinutes: 0, rawStatus: "P", remark: null, ...over,
  });

  it("marks a present day late from the LT remark", () => {
    expect(toDayRecord(d({ remark: "LT" }))).toMatchObject({ status: "present", late: true, earlyOut: false });
  });

  it("reads several tokens out of one remark", () => {
    expect(toDayRecord(d({ remark: "MIS-LT-EO-OT" }))).toMatchObject({ late: true, earlyOut: true });
  });

  it("does not mistake EI (early in) for LT or EO", () => {
    expect(toDayRecord(d({ remark: "EI-OT" }))).toMatchObject({ late: false, earlyOut: false });
  });

  it("keeps an absent day absent and never late", () => {
    expect(toDayRecord(d({ rawStatus: "A", inTime: null, outTime: null, remark: "LT" }))).toMatchObject({
      status: "absent", late: false,
    });
  });

  it("counts a week off that was punched as present — and neither late nor early out", () => {
    expect(toDayRecord(d({ rawStatus: "WO", remark: "LT-OT" }))).toEqual({
      status: "present", late: false, earlyOut: false, workedOnOffDay: true,
    });
  });

  it("leaves a week off nobody came in on as a week off", () => {
    expect(toDayRecord(d({ rawStatus: "WO", inTime: null, outTime: null }))).toMatchObject({
      status: "weekly_off", workedOnOffDay: false,
    });
  });

  it("reads holiday and leave codes", () => {
    expect(toDayRecord(d({ rawStatus: "H", inTime: null })).status).toBe("holiday");
    expect(toDayRecord(d({ rawStatus: "CL", inTime: null })).status).toBe("on_leave");
  });

  it("maps a code it has never seen to unknown, not absent", () => {
    expect(toDayRecord(d({ rawStatus: "QQ", inTime: null })).status).toBe("unknown");
  });
});

describe("day arithmetic", () => {
  it("lists every day between two, across a month end and a year end", () => {
    expect(daysBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("takes the n days before today, never today itself", () => {
    expect(lastDaysBefore("2026-12-07", 3)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(lastDaysBefore("2027-01-02", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });
});

// --- syncHistory, with the portal and the database stood in for ------------

const mocks = vi.hoisted(() => ({
  fetchDailyReport: vi.fn(),
  executeRaw: vi.fn(async () => 1),
  findManyEmployees: vi.fn(),
  findManyDays: vi.fn(),
  groupByDays: vi.fn(),
}));
vi.mock("../prisma", () => ({
  prisma: {
    attendanceEmployee: { findMany: mocks.findManyEmployees },
    attendanceDay: { findMany: mocks.findManyDays, groupBy: mocks.groupByDays },
    $executeRaw: mocks.executeRaw,
    attendanceSyncRun: { create: vi.fn(), update: vi.fn() },
  },
}));
vi.mock("./daily-report", () => ({ fetchDailyReport: mocks.fetchDailyReport }));
vi.mock("./config", async (orig) => ({
  ...(await orig<typeof import("./config")>()),
  teamOfficeCredentials: () => ({ corporateId: "c", username: "u", password: "p" }),
}));

describe("syncHistory", () => {
  const session = {} as never;
  const report = (date: string, people: string[][]) => ({
    date: date.split("/").reverse().join("-"),
    fileName: "x.xls",
    sheets: [sheet(date, dept("Front Office", 1, 0, people))],
  });

  beforeEach(() => {
    mocks.executeRaw.mockClear();
    mocks.fetchDailyReport.mockReset();
    mocks.findManyDays.mockResolvedValue([]);
    // 0002 has been on file since the start of the month.
    mocks.groupByDays.mockResolvedValue([{ empCode: "0002", _min: { date: new Date(Date.UTC(2026, 11, 1)) } }]);
    mocks.findManyEmployees.mockResolvedValue([
      { empCode: "0016", dateOfJoining: null },
      { empCode: "0002", dateOfJoining: null }, // not in the report
    ]);
    mocks.fetchDailyReport.mockImplementation(async (_s: unknown, i: { date: string }) =>
      report(i.date.split("-").reverse().join("/"), [person("0016", "Prasanna")]),
    );
  });

  it("stores only days before today — never today, never the future", async () => {
    const { syncHistory } = await import("./history");
    const r = await syncHistory({ days: ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"], today: "2026-12-07", session });
    expect(r.days.map((d) => d.date)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(mocks.fetchDailyReport).toHaveBeenCalledTimes(2);
  });

  it("reads each day once, asking for the whole active roster", async () => {
    const { syncHistory } = await import("./history");
    await syncHistory({ days: ["2026-12-06", "2026-12-06"], today: "2026-12-07", session });
    expect(mocks.fetchDailyReport).toHaveBeenCalledTimes(1);
    expect(mocks.fetchDailyReport.mock.calls[0][1]).toEqual({ date: "2026-12-06", empCodes: ["0016", "0002"] });
  });

  it("stores people the report leaves out as absent, with no punch record", async () => {
    const { syncHistory } = await import("./history");
    const r = await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session });
    expect(r.days[0]).toMatchObject({ inReport: 1, noPunch: 1, days: 2 });
  });

  it("does not store an absence from before somebody joined", async () => {
    const { syncHistory } = await import("./history");
    mocks.findManyEmployees.mockResolvedValue([
      { empCode: "0016", dateOfJoining: null },
      { empCode: "0002", dateOfJoining: new Date(Date.UTC(2026, 11, 6)) },
    ]);
    const r = await syncHistory({ days: ["2026-12-05", "2026-12-06"], today: "2026-12-07", session });
    expect(r.days.map((d) => d.days)).toEqual([1, 2]); // 5th: 0016 only. 6th: both.
  });

  it("counts how many stored rows the report would change", async () => {
    const { syncHistory } = await import("./history");
    // 0016 is stored exactly as the report has it; 0002 was stored present.
    mocks.findManyDays.mockResolvedValue([
      { empCode: "0016", status: "present", inAt: new Date(Date.UTC(2026, 11, 6, 9, 31)), outAt: new Date(Date.UTC(2026, 11, 6, 18, 49)) },
      { empCode: "0002", status: "present", inAt: new Date(Date.UTC(2026, 11, 6, 9, 0)), outAt: null },
    ]);
    const r = await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session, apply: false });
    expect(r.days[0]).toMatchObject({ days: 2, changed: 1 });
  });

  it("counts a time that differs, and a row that is not stored yet", async () => {
    const { syncHistory } = await import("./history");
    mocks.findManyDays.mockResolvedValue([
      { empCode: "0016", status: "present", inAt: new Date(Date.UTC(2026, 11, 6, 9, 34)), outAt: new Date(Date.UTC(2026, 11, 6, 18, 49)) },
    ]);
    const r = await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session, apply: false });
    expect(r.days[0].changed).toBe(2); // 0016's in-time moved; 0002 had no stored row
  });

  it("does not invent absences for somebody from before the first day we have for them", async () => {
    const { syncHistory } = await import("./history");
    const r = await syncHistory({ days: ["2026-11-20", "2026-12-01", "2026-12-02"], today: "2026-12-07", session });
    // 0016 is in every report; 0002 (no joining date, first seen 1 Dec) only from the 1st.
    expect(r.days.map((d) => d.days)).toEqual([1, 2, 2]);
  });

  it("stores nothing for somebody with no joining date and nothing on file at all", async () => {
    const { syncHistory } = await import("./history");
    mocks.groupByDays.mockResolvedValue([]);
    const r = await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session });
    expect(r.days[0]).toMatchObject({ noPunch: 1, days: 1 });
  });

  it("writes nothing on a dry run", async () => {
    const { syncHistory } = await import("./history");
    await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session, apply: false });
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it("writes through one upsert statement per chunk when applying", async () => {
    const { syncHistory } = await import("./history");
    await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session });
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1);
  });

  it("refuses to write when the report lists nobody — a changed page is not an empty day", async () => {
    const { syncHistory } = await import("./history");
    mocks.fetchDailyReport.mockResolvedValue({ date: "2026-12-06", fileName: "x.xls", sheets: [[["nothing here"]]] });
    await expect(syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session })).rejects.toThrow(/listed no employees/);
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  // Filing one day's punches under another is how the whole of December went wrong.
  it("refuses a report that is for a different date than the one asked for", async () => {
    const { syncHistory } = await import("./history");
    mocks.fetchDailyReport.mockResolvedValue(report("05/12/2026", [person("0016", "Prasanna")]));
    await expect(syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session })).rejects.toThrow(/asked for 2026-12-06 but the report is for 2026-12-05/);
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it("ignores report rows for people not on our roster", async () => {
    const { syncHistory } = await import("./history");
    mocks.findManyEmployees.mockResolvedValue([{ empCode: "0016", dateOfJoining: null }]);
    mocks.fetchDailyReport.mockResolvedValue(report("06/12/2026", [person("0016", "Known"), person("9999", "Stranger")]));
    const r = await syncHistory({ days: ["2026-12-06"], today: "2026-12-07", session });
    expect(r.days[0]).toMatchObject({ inReport: 1, noPunch: 0, days: 1 });
  });
});
