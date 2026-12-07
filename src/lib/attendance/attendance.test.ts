import { describe, expect, it } from "vitest";
import {
  formatMinutes,
  isAtWork,
  isUnknownDay,
  isUnplannedAbsence,
  isWorkingDay,
  normalizeStatus,
  statusFor,
} from "./status";
import { cachedSource, describeAge, isProblem, liveSource } from "./freshness";
import { parseDashboardCards, parseEmployeeTable, istDate, type DashboardSnapshot, type PortalRow } from "./portal-client";
import { snapshotToDays, unaccountedFor } from "./snapshot";
import { clockToDate, parseApiDate } from "./sync";
import { mapDay, mapEmployee, parseClock, parseDuration, pick, rowsOf, toApiDate } from "./teamoffice-client";
import { basicAuthHeader } from "./config";
import { FEATURE_FLAGS, disabledFeatures, enabledFeatures, isFeatureEnabled } from "../features";
import { NAV, featureForPath, navFor } from "../rbac";

describe("somebody who does not punch", () => {
  const none = { status: "absent" as const, inAt: null, outAt: null };

  it("is unknown, not absent, on a day without a punch", () => {
    expect(statusFor(none, true)).toBe("unknown");
    expect(statusFor({ ...none, status: "weekly_off" }, true)).toBe("unknown");
  });

  it("keeps what was reported on a day they did punch", () => {
    expect(statusFor({ status: "present", inAt: new Date("2026-12-01T07:00:00Z"), outAt: null }, true)).toBe("present");
  });

  it("changes nothing for everybody else", () => {
    expect(statusFor(none, false)).toBe("absent");
  });
});

describe("normalizeStatus", () => {
  it("reads the spellings TeamOffice uses for one state", () => {
    for (const s of ["P", "p", "PR", "Present", " present "]) expect(normalizeStatus(s), s).toBe("present");
    for (const s of ["HF", "H/D", "½P", "Half Day"]) expect(normalizeStatus(s), s).toBe("half_day");
    for (const s of ["WO", "Weekly Off"]) expect(normalizeStatus(s), s).toBe("weekly_off");
    for (const s of ["CL", "SL", "LV"]) expect(normalizeStatus(s), s).toBe("on_leave");
  });

  it("maps an unrecognised code to unknown, never to absent", () => {
    // Absent is an accusation. A code we have not seen must look wrong, not
    // look like somebody skipping work.
    expect(normalizeStatus("XYZ")).toBe("unknown");
    expect(normalizeStatus("")).toBe("unknown");
    expect(normalizeStatus(null)).toBe("unknown");
    expect(normalizeStatus(undefined)).toBe("unknown");
  });

  it("separates unplanned absence from days nobody was expected in", () => {
    expect(isUnplannedAbsence("absent")).toBe(true);
    for (const s of ["weekly_off", "holiday", "on_leave", "present", "unknown"] as const) {
      expect(isUnplannedAbsence(s), s).toBe(false);
    }
  });

  it("counts a week off and a holiday out of the attendance denominator", () => {
    expect(isWorkingDay("weekly_off")).toBe(false);
    expect(isWorkingDay("holiday")).toBe(false);
    expect(isWorkingDay("unknown")).toBe(false);
    expect(isWorkingDay("absent")).toBe(true);
    expect(isWorkingDay("present")).toBe(true);
  });

  it("treats a half day as at work and an unreadable status as not", () => {
    expect(isAtWork("half_day")).toBe(true);
    expect(isAtWork("unknown")).toBe(false);
  });
});

describe("formatMinutes", () => {
  it("formats hours and minutes", () => {
    expect(formatMinutes(582)).toBe("9:42");
    expect(formatMinutes(5)).toBe("0:05");
  });
  it("leaves a missing value missing rather than showing 0:00", () => {
    expect(formatMinutes(null)).toBeNull();
    expect(formatMinutes(undefined)).toBeNull();
  });
});

describe("freshness", () => {
  const now = new Date("2026-10-30T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);

  it("calls recent database data cached, with its age", () => {
    const s = cachedSource(ago(20), null, now);
    expect(s.freshness).toBe("cached");
    expect(s.message).toContain("our own database");
    expect(s.message).toContain("20 minutes ago");
    expect(isProblem(s)).toBe(false);
  });

  it("calls old database data stale and says it may be out of date", () => {
    const s = cachedSource(ago(400), null, now);
    expect(s.freshness).toBe("stale");
    expect(s.message).toMatch(/may be out of date/);
    expect(s.message).toContain("hours ago");
    expect(isProblem(s)).toBe(true);
  });

  it("says there is nothing to trust when no sync ever succeeded", () => {
    const s = cachedSource(null, "login rejected", now);
    expect(s.freshness).toBe("unavailable");
    expect(s.error).toBe("login rejected");
    expect(isProblem(s)).toBe(true);
  });

  it("marks live data as live", () => {
    expect(liveSource().freshness).toBe("live");
    expect(isProblem(liveSource())).toBe(false);
  });

  it("describes ages in words", () => {
    expect(describeAge(ago(0), now)).toBe("just now");
    expect(describeAge(ago(90), now)).toBe("2 hours ago");
    expect(describeAge(ago(60 * 30), now)).toBe("yesterday");
  });
});

// ---------------------------------------------------------------------------
// The portal parsing. Fixtures mirror the structure of the real pages — the
// column headers and the card text are the ones captured from the live portal.
// ---------------------------------------------------------------------------
const presentTable = `
<table><thead><tr><th>Sr No</th><th>Empcode</th><th>Name</th><th>Department Name</th><th>In Time</th><th>Out Time</th></tr></thead>
<tbody>
<tr><td>1</td><td>0001</td><td>Prajith</td><td>Therapy</td><td>08:28</td><td>--:--</td></tr>
<tr><td>2</td><td>0003</td><td>Krishna</td><td>Therapy</td><td>08:23</td><td>17:40</td></tr>
</tbody></table>`;

const absentTable = `
<table><thead><tr><th>Sr No</th><th>Empcode</th><th>Name</th><th>Department Name</th></tr></thead>
<tbody><tr><td>1</td><td>0002</td><td>Nabraj</td><td>Housekeeping</td></tr></tbody></table>`;

describe("parseEmployeeTable", () => {
  it("reads in and out times, mapping the portal's blank marker to null", () => {
    const rows = parseEmployeeTable(presentTable);
    expect(rows).toEqual([
      { empCode: "0001", name: "Prajith", department: "Therapy", inTime: "08:28", outTime: null },
      { empCode: "0003", name: "Krishna", department: "Therapy", inTime: "08:23", outTime: "17:40" },
    ]);
  });

  it("finds columns by header, so a list without in/out columns still parses", () => {
    expect(parseEmployeeTable(absentTable)).toEqual([
      { empCode: "0002", name: "Nabraj", department: "Housekeeping", inTime: null, outTime: null },
    ]);
  });

  it("keeps the leading zero on an employee code", () => {
    expect(parseEmployeeTable(absentTable)[0].empCode).toBe("0002");
  });

  it("returns nothing for a page with no table rather than throwing", () => {
    expect(parseEmployeeTable("<html><body>No data</body></html>")).toEqual([]);
    expect(parseEmployeeTable("")).toEqual([]);
  });
});

const card = (n: string, label: string, href = "/x/token") =>
  `<div class="card"><a href="${href}"><em></em><div>${n}</div><div>${label}</div></a></div>`;

describe("parseDashboardCards", () => {
  const html = [
    card("100", "Active Emp."),
    card("58 58", "Present Emp."),
    card("48", "Late Arrival"),
    card("42", "Absent Emp."),
    card("0", "DeActive Emp."),
    card("0", "Week Off Emp."),
    card("0", "Selfie Punch"),
    card("0", "Leave Emp."),
  ].join("");

  it("identifies all eight lists", () => {
    const cards = parseDashboardCards(html);
    expect(cards.map((c) => c.list)).toEqual([
      "active", "present", "late", "absent", "deactive", "weekOff", "selfie", "leave",
    ]);
  });

  it("does not mistake DeActive for Active", () => {
    // "DeActive Emp." contains the text "Active Emp." — the bug this guards.
    const cards = parseDashboardCards(card("3", "DeActive Emp.") + card("97", "Active Emp."));
    expect(cards.find((c) => c.list === "deactive")?.count).toBe(3);
    expect(cards.find((c) => c.list === "active")?.count).toBe(97);
  });

  it("takes the first number when the portal prints it twice", () => {
    expect(parseDashboardCards(html).find((c) => c.list === "present")?.count).toBe(58);
  });

  it("ignores a card with no link", () => {
    expect(parseDashboardCards(`<div class="card"><div>5</div><div>Active Emp.</div></div>`)).toEqual([]);
  });
});

function snapshot(partial: Partial<Record<keyof DashboardSnapshot["lists"], PortalRow[]>>): DashboardSnapshot {
  const empty = { active: [], present: [], late: [], absent: [], deactive: [], weekOff: [], selfie: [], leave: [] };
  const lists = { ...empty, ...partial } as DashboardSnapshot["lists"];
  const counts = Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length])) as DashboardSnapshot["counts"];
  return { date: "2026-10-30", lists, counts };
}
const row = (empCode: string, extra: Partial<PortalRow> = {}): PortalRow => ({
  empCode, name: `E${empCode}`, department: "Therapy", inTime: null, outTime: null, ...extra,
});

describe("snapshotToDays", () => {
  it("flags a late arrival as present-and-late, not as a separate status", () => {
    const days = snapshotToDays(
      snapshot({
        present: [row("0001", { inTime: "08:28" }), row("0003", { inTime: "07:55" })],
        late: [row("0001", { inTime: "08:28" })],
      }),
    );
    const a = days.find((d) => d.empCode === "0001")!;
    const b = days.find((d) => d.empCode === "0003")!;
    expect(a).toMatchObject({ status: "present", late: true, inTime: "08:28" });
    expect(b).toMatchObject({ status: "present", late: false });
  });

  it("counts somebody who punched in on their week off as present", () => {
    const days = snapshotToDays(
      snapshot({ present: [row("0007", { inTime: "10:46" })], weekOff: [row("0007"), row("0009")] }),
    );
    const by = Object.fromEntries(days.map((d) => [d.empCode, d]));
    expect(by["0007"].status).toBe("present");
    expect(by["0007"].inTime).toBe("10:46");
    // The person who stayed home on their day off is still a week off.
    expect(by["0009"].status).toBe("weekly_off");
  });

  // 7 Dec 2026: the portal's Present list was exactly its three Week Off names,
  // each with "--:--" for in and out. They had not come in.
  it("does not count somebody on the Present list as present when they are on a week off and never punched", () => {
    const days = snapshotToDays(
      snapshot({
        present: [row("0013"), row("0126", { inTime: "--:--" as never }), row("0001", { inTime: "08:28" })],
        weekOff: [row("0013"), row("0126")],
      }),
    );
    const by = Object.fromEntries(days.map((d) => [d.empCode, d]));
    expect(by["0013"].status).toBe("weekly_off");
    expect(by["0013"].rawStatus).toBe("weekOff");
    expect(by["0001"].status).toBe("present");
  });

  it("keeps a Present row with no times as present when they are not on the Week Off list", () => {
    const days = snapshotToDays(snapshot({ present: [row("0044")] }));
    expect(days[0]).toMatchObject({ status: "present", rawStatus: "present" });
  });

  it("gives leave and week off precedence over absent", () => {
    // Counting somebody absent on a day they were entitled to be off is the
    // mistake this ordering exists to prevent.
    const days = snapshotToDays(
      snapshot({ absent: [row("0002"), row("0005")], leave: [row("0002")], weekOff: [row("0005")] }),
    );
    expect(days.find((d) => d.empCode === "0002")?.status).toBe("on_leave");
    expect(days.find((d) => d.empCode === "0005")?.status).toBe("weekly_off");
  });

  it("treats someone only on the Late list as present", () => {
    // The portal's lists are recalculated separately; mid-recalculation a late
    // row can exist before its present row does. They punched in — they are at work.
    const days = snapshotToDays(snapshot({ late: [row("0009", { inTime: "09:10" })] }));
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ status: "present", late: true, inTime: "09:10" });
  });

  it("produces one row per person however many lists they appear on", () => {
    const days = snapshotToDays(
      snapshot({ present: [row("0001")], late: [row("0001")], absent: [row("0001")] }),
    );
    expect(days.filter((d) => d.empCode === "0001")).toHaveLength(1);
  });

  it("reports roster members who appear on no list, without inventing a status for them", () => {
    const s = snapshot({ active: [row("0001"), row("0002"), row("0003")], present: [row("0001")] });
    const days = snapshotToDays(s);
    expect(days).toHaveLength(1);
    expect(unaccountedFor(s, days)).toEqual(["0002", "0003"]);
  });
});

describe("teamoffice-client helpers", () => {
  it("formats the API's date as dd/MM/yyyy", () => {
    expect(toApiDate(new Date(Date.UTC(2026, 9, 5)))).toBe("05/10/2026");
  });

  it("parses dd/MM/yyyy as day-first, not month-first", () => {
    // 13/10/2026 is not a date in American order, so a month-first parse would
    // drop half the month and misdate the other half.
    expect(parseApiDate("13/10/2026")?.toISOString()).toBe("2026-10-13T00:00:00.000Z");
    expect(parseApiDate("05/10/2026")?.toISOString()).toBe("2026-10-05T00:00:00.000Z");
    expect(parseApiDate("2026-10-30")?.toISOString()).toBe("2026-10-30T00:00:00.000Z");
    expect(parseApiDate("garbage")).toBeNull();
  });

  it("reads clock times in the formats the API uses", () => {
    expect(parseClock("08:57")).toBe(8 * 60 + 57);
    expect(parseClock("8:57 PM")).toBe(20 * 60 + 57);
    expect(parseClock("12:05 AM")).toBe(5);
    expect(parseClock("0857")).toBe(8 * 60 + 57);
    expect(parseClock("--:--")).toBeNull();
    expect(parseClock(null)).toBeNull();
    expect(parseClock("25:00")).toBeNull();
  });

  it("anchors a clock reading to its date", () => {
    const d = new Date(Date.UTC(2026, 9, 30));
    expect(clockToDate(d, "08:28")?.toISOString()).toBe("2026-10-30T08:28:00.000Z");
    expect(clockToDate(d, "--:--")).toBeNull();
  });

  it("reads durations written as H:MM, minutes, or decimal hours", () => {
    expect(parseDuration("9:42")).toBe(582);
    expect(parseDuration("582")).toBe(582);
    expect(parseDuration("9.5")).toBe(570);
    expect(parseDuration("--:--")).toBeNull();
  });

  it("matches field names case- and separator-insensitively", () => {
    const r = { In_Time: "08:00", empcode: "0042" };
    expect(pick(r, "INTime", "InTime")).toBe("08:00");
    expect(pick(r, "EmpCode")).toBe("0042");
    expect(pick(r, "Missing")).toBeNull();
  });

  it("unwraps a response whether it is a bare array or an object holding one", () => {
    expect(rowsOf([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(rowsOf({ InOutPunchData: [{ a: 1 }], Error: false })).toEqual([{ a: 1 }]);
  });

  it("raises the API's in-band error rather than returning no rows", () => {
    // It reports a rejected login as HTTP 200 with {"Error":true,"Msg":...}.
    // Treated as an empty roster it would look like everybody had left.
    expect(() => rowsOf({ Error: "Unauthorized Login", Data: [] })).toThrow("Unauthorized Login");
  });

  it("maps an employee, treating anything not clearly inactive as active", () => {
    expect(mapEmployee({ Empcode: "0042", Name: "A", ActiveStatus: "De Active" })?.active).toBe(false);
    expect(mapEmployee({ Empcode: "0042", Name: "A", ActiveStatus: "Active" })?.active).toBe(true);
    expect(mapEmployee({ Empcode: "0042", Name: "A", ActiveStatus: "something new" })?.active).toBe(true);
    expect(mapEmployee({ Name: "no code" })).toBeNull();
  });

  it("maps a day row", () => {
    const d = mapDay({ Empcode: "0042", DateString: "30/10/2026", Status: "P", INTime: "08:28", WorkTime: "9:00" });
    expect(d).toMatchObject({ empCode: "0042", date: "30/10/2026", status: "P", inTime: "08:28", workedMinutes: 540 });
  });

  it("builds the three-part Basic credential TeamOffice expects", () => {
    const header = basicAuthHeader({ corporateId: "CORP", username: "a b", password: "pw" });
    expect(header.startsWith("Basic ")).toBe(true);
    expect(Buffer.from(header.slice(6), "base64").toString()).toBe("CORP:a b:pw");
  });

  it("computes today's date in IST, not UTC", () => {
    // 20:00 UTC on the 30th is 01:30 on the 31st in India.
    expect(istDate(new Date("2026-10-30T20:00:00Z"))).toBe("2026-10-31");
    expect(istDate(new Date("2026-10-30T10:00:00Z"))).toBe("2026-10-30");
  });
});

describe("feature flags", () => {
  it("knows the attendance flag, and every flag in features.json is a plain boolean", () => {
    // Not asserting WHICH way it is set: that is the deployment's choice, and
    // switching attendance off is a supported state (see features.test.ts).
    expect(Object.keys(FEATURE_FLAGS)).toContain("attendance");
    for (const [name, value] of Object.entries(FEATURE_FLAGS)) expect(typeof value, name).toBe("boolean");
    expect(enabledFeatures().length + disabledFeatures().length).toBe(Object.keys(FEATURE_FLAGS).length);
    expect(typeof isFeatureEnabled("attendance")).toBe("boolean");
  });

  it("lists a flag for every nav item, so none can be added without a switch", () => {
    for (const item of NAV) {
      expect(FEATURE_FLAGS[item.feature], `${item.href} -> ${item.feature}`).toBeDefined();
    }
  });

  it("resolves a nested path to its feature", () => {
    expect(featureForPath("/attendance")).toBe("attendance");
    expect(featureForPath("/attendance/0042")).toBe("attendance");
    expect(featureForPath("/leads/abc")).toBe("leads");
    expect(featureForPath("/nowhere")).toBeNull();
  });
});

describe("isUnknownDay", () => {
  it("is true for no record and for an unreadable status, false for every real one", () => {
    expect(isUnknownDay(null)).toBe(true);
    expect(isUnknownDay(undefined)).toBe(true);
    expect(isUnknownDay("unknown")).toBe(true);
    for (const s of ["present", "absent", "half_day", "weekly_off", "holiday", "on_leave", "mis_punch"] as const) {
      expect(isUnknownDay(s), s).toBe(false);
    }
  });
});
