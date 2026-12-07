import type { AttendanceStatus } from "@prisma/client";
import { normalizeStatus } from "./status";
import type { Grid } from "./xlsx";

/**
 * Turning TeamOffice's Daily Performance sheet into one day.
 *
 * The sheet is one table per department, a row per employee:
 *
 *   Daily Performance Report | Date :- | 04/12/2026
 *   Dept. Name | Front Office | Total Present :- 2  Total Absent :- 1  Total Late In :- 2 …
 *   Empcode | Name | Shift | INTime | Late In | Erl Out | OUTTime | Work+OT | Over Time | Status | Remark
 *   0016 | Prasanna Lakshmi | 8 | 09:31 | 00:01 | 00:00 | 18:49 | 09:18 | 00:18 | P | LT-OT
 *
 * Columns are found by their header text, not their position, and the sheet
 * has a blank first column that the reader must not count.
 *
 * Why daily and not the Monthly Report: for December 2026 the Month Datewise
 * Performance sheet was off by one person — each employee's block held the
 * next employee's punches (code 0073, a gardener, showed 09:31–18:34, the
 * doctor after him) — and some blocks printed the same date several times.
 * Checked on 1–6 December: the monthly sheet matched what we had stored on 436
 * of 450 person-days and disagreed with this report on 372 in/out times. This
 * report, and the raw Daily IN/OUT report, agree with each other on every row
 * and with each person's shift.
 *
 * A few people are printed twice (identical rows). The parser returns one row
 * per person: two rows for one day cannot both be stored.
 */

export interface ReportDay {
  /** yyyy-mm-dd */
  date: string;
  shift: string | null;
  inTime: string | null;
  outTime: string | null;
  workedMinutes: number | null;
  overtimeMinutes: number | null;
  /** Minutes short of the shift. Not in the daily sheet, so null from it. */
  lessMinutes: number | null;
  /** The Status column as printed — "P", "A", "WO", … */
  rawStatus: string;
  /** The Remark column as printed — "LT", "LT-EO-OT", "--", … */
  remark: string | null;
}

export interface ReportEmployee {
  empCode: string;
  name: string;
  department: string | null;
  day: ReportDay;
}

export interface DailyReportRead {
  /** yyyy-mm-dd, as the sheet itself says. */
  date: string | null;
  employees: ReportEmployee[];
  /** Departments whose own "Total Present / Total Absent" line disagrees with
   *  their rows. A sign the sheet was read wrongly; logged, never fatal. */
  summaryMismatches: string[];
}

const DMY = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** "09:29" → "09:29"; the "--:--" placeholder (and anything else) → null. */
function clock(raw: string | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((raw ?? "").trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/** "08:56" → 536. Hours may run past 24 in totals; blank/placeholder → null. */
function minutes(raw: string | undefined): number | null {
  const m = /^(\d+):(\d{2})$/.exec((raw ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]/g, "");

export function parseDailyReport(grid: Grid): DailyReportRead {
  let date: string | null = null;
  let department: string | null = null;
  let summary: { present: number; absent: number } | null = null;
  let cols: Record<string, number> | null = null;
  const found: ReportEmployee[] = [];
  const perDept = new Map<string, { summary: { present: number; absent: number }; present: number; absent: number }>();

  for (const raw of grid) {
    const cells = raw.map((c) => (c ?? "").trim());
    const at = cells.findIndex(Boolean);
    if (at < 0) continue;
    const row = cells.slice(at);

    if (date === null && /daily performance report/i.test(row[0])) {
      const d = row.map((c) => DMY.exec(c)).find(Boolean);
      if (d) date = `${d![3]}-${d![2]}-${d![1]}`;
    } else if (row[0] === "Dept. Name") {
      department = row[1] || null;
      const m = /Total Present\s*:-\s*(\d+)\s+Total Absent\s*:-\s*(\d+)/i.exec(row[2] ?? "");
      summary = m ? { present: Number(m[1]), absent: Number(m[2]) } : null;
      cols = null;
    } else if (row[0] === "Empcode") {
      cols = Object.fromEntries(row.map((h, i) => [norm(h), i]));
    } else if (cols && /^\d+$/.test(row[0])) {
      const get = (name: string) => row[cols![norm(name)]];
      const remark = (get("Remark") ?? "").trim();
      const rawStatus = (get("Status") ?? "").trim();
      found.push({
        empCode: row[0],
        name: (get("Name") ?? "").trim(),
        department,
        day: {
          date: date ?? "",
          shift: (get("Shift") ?? "").trim() || null,
          inTime: clock(get("INTime")),
          outTime: clock(get("OUTTime")),
          workedMinutes: minutes(get("Work+OT")),
          overtimeMinutes: minutes(get("Over Time")),
          lessMinutes: null,
          rawStatus,
          remark: remark && remark !== "--" ? remark : null,
        },
      });
      if (department && summary) {
        const t = perDept.get(department) ?? { summary, present: 0, absent: 0 };
        if (rawStatus === "P") t.present++;
        if (rawStatus === "A") t.absent++;
        perDept.set(department, t);
      }
    }
  }

  const employees = onePerPerson(found);

  // The department's own totals count its rows either with or without the
  // people printed twice. Disagreeing with both means the sheet was misread.
  const summaryMismatches: string[] = [];
  for (const [dept, t] of perDept) {
    const rows = employees.filter((e) => e.department === dept);
    const uniqueP = rows.filter((e) => e.day.rawStatus === "P").length;
    const uniqueA = rows.filter((e) => e.day.rawStatus === "A").length;
    const matches = (p: number, a: number) => p === t.summary.present && a === t.summary.absent;
    if (!matches(t.present, t.absent) && !matches(uniqueP, uniqueA)) summaryMismatches.push(dept);
  }
  return { date, employees, summaryMismatches };
}

/** Which of two rows for the same person to keep: the one with a punch, then
 *  the earlier arrival, then the later departure. */
function fuller(a: ReportEmployee, b: ReportEmployee): ReportEmployee {
  const x = a.day;
  const y = b.day;
  if (x.inTime !== y.inTime) {
    if (x.inTime === null) return b;
    if (y.inTime === null) return a;
    return y.inTime < x.inTime ? b : a;
  }
  return (y.outTime ?? "") > (x.outTime ?? "") ? b : a;
}

function onePerPerson(rows: ReportEmployee[]): ReportEmployee[] {
  const people = new Map<string, ReportEmployee>();
  for (const r of rows) {
    const seen = people.get(r.empCode);
    people.set(r.empCode, seen ? fuller(seen, r) : r);
  }
  return [...people.values()];
}

export interface DayRecord {
  status: AttendanceStatus;
  late: boolean;
  earlyOut: boolean;
  /** Worked on a day the shift calls an off day. */
  workedOnOffDay: boolean;
}

/**
 * What a report row means.
 *
 * Week off that was PUNCHED is somebody who came in on their day off. The
 * portal counts them present on its own dashboard chart (checked day by day
 * against /Dashboard/BarGraph for October: the only days our counts differed
 * were Saturdays, by exactly the week-off rows with punches), so they are
 * present here too. They are neither late nor early out — there was no shift
 * to be late for — which is also how the portal tallies them.
 *
 * Late and early out come from the remark's tokens ("LT-EO-OT" → LT, EO, OT)
 * and only count on a day somebody was actually at work.
 */
export function toDayRecord(d: ReportDay): DayRecord {
  const base = normalizeStatus(d.rawStatus);
  const punched = d.inTime !== null;
  const workedOnOffDay = base === "weekly_off" && punched;
  const status: AttendanceStatus = workedOnOffDay ? "present" : base;

  const tokens = new Set((d.remark ?? "").split("-").map((t) => t.trim().toUpperCase()));
  const atWork = !workedOnOffDay && (status === "present" || status === "half_day" || status === "mis_punch");
  return {
    status,
    late: atWork && tokens.has("LT"),
    earlyOut: atWork && tokens.has("EO"),
    workedOnOffDay,
  };
}
