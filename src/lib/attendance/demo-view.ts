/**
 * Deliberately NOT a client module: the attendance page is a server
 * component, and a "use client" file imported from one becomes a client
 * reference rather than something the server can call.
 *
 * DEMO BRANCH: the attendance page is a server component that reads the
 * mirror of the TeamOffice biometric device straight from Postgres. There is
 * neither a database nor a device behind this build, so the same two views
 * are assembled from the demo store instead — through the module's own pure
 * helpers, so the donut, the month chart and the rankings are counted the way
 * production counts them.
 */
import type { AttendanceStatus } from "@prisma/client";
import { DEMO_USERS } from "@/lib/demo/seed";
import { dailyBreakdown, monthlySeries, parseMetric, personStats, topBy, type DayFacts } from "./analytics";
import type { AttendanceAnalytics, AttendanceView, EmployeeDayView, EmployeeMonthView } from "./service";

/** One department per handful of people, so the breakdown has rows. */
const DEPARTMENTS = ["Front office", "Therapy", "Kitchen", "Housekeeping"];
const deptOf = (empCode: string) => DEPARTMENTS[Math.abs(hash(empCode)) % DEPARTMENTS.length]!;
function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

/**
 * The roster, generated here rather than read from the demo store: that store
 * is a "use client" module backed by localStorage, and this runs on the
 * server. Same staff and the same shape the store's own seed builds, so the
 * page and the rest of the demo agree on who works here.
 */
function rows() {
  const out: { empCode: string; name: string; day: string; firstIn: string | null; lastOut: string | null; minutes: number; status: string }[] = [];
  const DAY = 86_400_000;
  const now = Date.now();
  DEMO_USERS.slice(0, 6).forEach((u, ui) => {
    // From today back a month, so the page opens on a day with people on it.
    for (let d = 0; d <= 30; d++) {
      const when = new Date(now - d * DAY);
      const day = when.toISOString().slice(0, 10);
      const weekday = when.getUTCDay();
      const off = weekday === 0 || (ui + d) % 11 === 0;
      const inMin = 9 * 60 + ((ui * 7 + d) % 25);
      const outMin = 18 * 60 + ((ui * 5 + d) % 40);
      const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      out.push({
        empCode: `EMP${String(101 + ui)}`,
        name: u.name,
        day,
        firstIn: off ? null : hhmm(inMin),
        lastOut: off ? null : hhmm(outMin),
        minutes: off ? 0 : outMin - inMin,
        status: off ? (weekday === 0 ? "week_off" : "absent") : outMin - inMin < 300 ? "half_day" : "present",
      });
    }
  });
  return out;
}

const toStatus = (s: string): AttendanceStatus =>
  (s === "present"
    ? "present"
    : s === "half_day"
      ? "half_day"
      : s === "week_off"
        ? "weekly_off"
        : s === "leave"
          ? "on_leave"
          : "absent") as AttendanceStatus;

/** An IST clock time kept as a UTC instant, the way the real rows store it. */
const clockToDate = (day: string, hhmm: string | null) => (hhmm ? new Date(`${day}T${hhmm}:00.000Z`) : null);

export function demoAttendanceView(input: { date?: string; departmentId?: number | null }): AttendanceView {
  const all = rows();
  const today = all.map((r) => r.day).sort().reverse()[0] ?? new Date().toISOString().slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date ?? "") ? input.date! : today;
  const onDay = all.filter((r) => r.day === date);
  const view = onDay.map((r) => ({
    empCode: r.empCode,
    name: r.name,
    department: deptOf(r.empCode),
    designation: null,
    status: toStatus(r.status),
    // Anything after 09:15 counts as late, which is the shift the seed uses.
    late: Boolean(r.firstIn && r.firstIn > "09:15"),
    inAt: clockToDate(r.day, r.firstIn),
    outAt: clockToDate(r.day, r.lastOut),
  }));
  const count = (p: (v: (typeof view)[number]) => boolean) => view.filter(p).length;
  return {
    date,
    isToday: date === today,
    isFuture: false,
    source: {
      freshness: "cached",
      syncedAt: new Date(`${date}T19:30:00.000Z`),
      error: null,
      message: "Read from this demo's own data — there is no TeamOffice device behind it.",
    },
    counts: {
      active: view.length,
      present: count((v) => v.status === "present" || v.status === "half_day"),
      late: count((v) => v.late),
      absent: count((v) => v.status === "absent"),
      weekOff: count((v) => v.status === "weekly_off"),
      onLeave: count((v) => v.status === "on_leave"),
      noRecord: 0,
    },
    rows: view,
    unknownRows: [],
    departments: DEPARTMENTS.map((name, i) => ({ id: i + 1, name })),
  };
}

export function demoAttendanceAnalytics(input: { date: string; month?: string; metric?: string }): AttendanceAnalytics {
  const all = rows();
  const month = /^\d{4}-\d{2}$/.test(input.month ?? "") ? input.month! : input.date.slice(0, 7);
  const view = demoAttendanceView({ date: input.date });

  // The month, one point per day, counted by the module's own helper.
  const inMonth = all.filter((r) => r.day.startsWith(month));
  const facts: DayFacts[] = inMonth.map((r) => ({
    date: r.day,
    status: toStatus(r.status),
    late: Boolean(r.firstIn && r.firstIn > "09:15"),
    earlyOut: Boolean(r.lastOut && r.lastOut < "17:30"),
  }));

  const depts = new Map<string, { id: number | null; name: string; total: number; present: number; late: number; absent: number; other: number }>();
  for (const r of view.rows) {
    const name = r.department ?? "Unassigned";
    const row = depts.get(name) ?? { id: DEPARTMENTS.indexOf(name) + 1, name, total: 0, present: 0, late: 0, absent: 0, other: 0 };
    row.total += 1;
    if (r.status === "present" || r.status === "half_day") row.present += 1;
    else if (r.status === "absent") row.absent += 1;
    else row.other += 1;
    if (r.late) row.late += 1;
    depts.set(name, row);
  }

  // Ranked over the month, per person, the same way the service does it.
  const perPerson = new Map<string, { empCode: string; name: string; days: DayFacts[] }>();
  for (const r of inMonth) {
    const cur = perPerson.get(r.empCode) ?? { empCode: r.empCode, name: r.name, days: [] };
    cur.days.push({ date: r.day, status: toStatus(r.status), late: Boolean(r.firstIn && r.firstIn > "09:15"), earlyOut: false });
    perPerson.set(r.empCode, cur);
  }
  const ranked = [...perPerson.values()].map((p) => ({ empCode: p.empCode, name: p.name, days: p.days }));

  return {
    date: input.date,
    month,
    metric: parseMetric(input.metric),
    daily: dailyBreakdown(view.rows.map((r) => ({ status: r.status, late: r.late }))),
    series: monthlySeries(facts, month),
    departments: [...depts.values()].sort((a, b) => a.name.localeCompare(b.name)),
    attention: {
      late: topBy(ranked, (d) => d.late),
      absent: topBy(ranked, (d) => d.status === "absent"),
      noPunchPeople: 0,
    },
  };
}

/** One person's month, for the drill-down the daily table links into. */
export function demoEmployeeMonth(empCode: string, month?: string): EmployeeMonthView {
  const all = rows().filter((r) => r.empCode === empCode);
  const months = [...new Set(all.map((r) => r.day.slice(0, 7)))].sort();
  const ym = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : months[months.length - 1] ?? new Date().toISOString().slice(0, 7);
  const person = all[0];

  const dayView = (r: (typeof all)[number]): EmployeeDayView => {
    const status = toStatus(r.status);
    const late = Boolean(r.firstIn && r.firstIn > "09:15");
    return {
      date: r.day,
      status,
      late,
      earlyOut: Boolean(r.lastOut && r.lastOut < "17:30"),
      inAt: clockToDate(r.day, r.firstIn),
      outAt: clockToDate(r.day, r.lastOut),
      workedMinutes: r.minutes || null,
      overtimeMinutes: r.minutes > 540 ? r.minutes - 540 : null,
      workedOnOffDay: false,
      remark: null,
    };
  };
  const statsFor = (ms: string) =>
    personStats(
      all
        .filter((r) => r.day.startsWith(ms))
        .map((r) => {
          const toMin = (hhmm: string | null) => (hhmm ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) : null);
          return {
            date: r.day,
            status: toStatus(r.status),
            late: Boolean(r.firstIn && r.firstIn > "09:15"),
            earlyOut: Boolean(r.lastOut && r.lastOut < "17:30"),
            workedOnOffDay: false,
            inMinutes: toMin(r.firstIn),
            outMinutes: toMin(r.lastOut),
            workedMinutes: r.minutes || null,
            overtimeMinutes: r.minutes > 540 ? r.minutes - 540 : null,
            noPunchRecord: !r.firstIn && !r.lastOut,
          };
        }),
    );

  return {
    employee: person
      ? {
          empCode,
          name: person.name,
          active: true,
          department: deptOf(empCode),
          designation: null,
          mobile: null,
          shift: "09:00 – 18:00",
          dateOfJoining: null,
          doesNotPunch: false,
        }
      : null,
    month: ym,
    source: {
      freshness: "cached",
      syncedAt: new Date(),
      error: null,
      message: "Read from this demo's own data — there is no TeamOffice device behind it.",
    },
    days: all.filter((r) => r.day.startsWith(ym)).sort((a, b) => (a.day < b.day ? -1 : 1)).map(dayView),
    stats: statsFor(ym),
    // Newest first, as the page's history table expects.
    history: months.slice().reverse().map((m) => ({ month: m, stats: statsFor(m) })),
    range: { first: months[0] ?? null, last: months[months.length - 1] ?? null },
  };
}
