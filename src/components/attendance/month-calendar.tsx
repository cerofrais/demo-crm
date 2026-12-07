import type { AttendanceStatus } from "@prisma/client";
import type { EmployeeDayView } from "@/lib/attendance/service";
import { STATUS_LABEL } from "@/lib/attendance/status";
import { cn } from "@/lib/utils";

/**
 * One person's month as a calendar, weeks starting Monday (the portal's own
 * setting). A day with nothing stored is drawn dashed and blank — "we were not
 * told" — never as an absence.
 */

const CELL: Record<AttendanceStatus, string> = {
  present: "border-emerald-200 bg-emerald-50",
  absent: "border-rose-200 bg-rose-50",
  half_day: "border-amber-200 bg-amber-50",
  weekly_off: "border-slate-200 bg-slate-50",
  holiday: "border-sky-200 bg-sky-50",
  on_leave: "border-violet-200 bg-violet-50",
  mis_punch: "border-orange-200 bg-orange-50",
  unknown: "border-zinc-200 bg-zinc-50",
};

const TEXT: Record<AttendanceStatus, string> = {
  present: "text-emerald-700",
  absent: "text-rose-700",
  half_day: "text-amber-700",
  weekly_off: "text-slate-500",
  holiday: "text-sky-700",
  on_leave: "text-violet-700",
  mis_punch: "text-orange-700",
  unknown: "text-zinc-500",
};

/** What a cell says when there is no room for the word. */
const SHORT: Record<AttendanceStatus, string> = {
  present: "P",
  absent: "A",
  half_day: "½",
  weekly_off: "W",
  holiday: "H",
  on_leave: "LV",
  mis_punch: "M",
  unknown: "?",
};

const clock = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : null);
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** `short` shows on a phone, `full` from the sm breakpoint up. */
function Badge({ short, full, tone }: { short: string; full: string; tone: string }) {
  return (
    <span className={cn("rounded px-1 text-[10px] font-medium leading-4", tone)} title={full}>
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{full}</span>
    </span>
  );
}

export function MonthCalendar({ month, days, today }: { month: string; days: EmployeeDayView[]; today: string }) {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  const byDate = new Map(days.map((d) => [d.date, d]));

  const cells: Array<{ day: number; date: string } | null> = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: count }, (_, i) => ({
      day: i + 1,
      date: `${month}-${String(i + 1).padStart(2, "0")}`,
    })),
  ];

  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] sm:gap-1.5 sm:text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {WEEKDAYS.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((c, i) => {
          if (!c) return <div key={`pad-${i}`} />;
          const d = byDate.get(c.date);
          const future = c.date > today;
          const isToday = c.date === today;
          const inT = clock(d?.inAt ?? null);
          const outT = clock(d?.outAt ?? null);
          return (
            <div
              key={c.date}
              className={cn(
                "min-h-[3.25rem] min-w-0 overflow-hidden rounded-md border p-1 text-xs sm:min-h-[5.5rem] sm:p-1.5",
                d ? CELL[d.status] : "border-dashed border-border bg-background",
                future && "opacity-50",
                isToday && "ring-2 ring-primary ring-offset-1",
              )}
              title={d ? `${c.date} · ${STATUS_LABEL[d.status]}${d.remark ? ` · ${d.remark}` : ""}` : `${c.date} · nothing stored`}
            >
              <div className="flex items-start justify-between">
                <span className="text-sm font-semibold tabular-nums">{c.day}</span>
                {d && (
                  <span className={cn("text-[10px] font-semibold uppercase", TEXT[d.status])}>
                    <span className="sm:hidden">{d.workedOnOffDay ? "P+" : SHORT[d.status]}</span>
                    <span className="hidden sm:inline">{d.workedOnOffDay ? "Off day" : STATUS_LABEL[d.status]}</span>
                  </span>
                )}
              </div>
              {d && (inT || outT) && (
                <p className="mt-1 hidden tabular-nums text-muted-foreground sm:block">
                  {inT ?? "—"}
                  <span className="mx-0.5">–</span>
                  {outT ?? "—"}
                </p>
              )}
              {d && (d.late || d.earlyOut) && (
                <div className="mt-0.5 flex flex-wrap gap-0.5 sm:mt-1 sm:gap-1">
                  {d.late && <Badge short="L" full="Late" tone="bg-amber-100 text-amber-700" />}
                  {d.earlyOut && <Badge short="E" full="Early out" tone="bg-sky-100 text-sky-700" />}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarLegend() {
  const items: Array<[AttendanceStatus, string]> = [
    ["present", "Present"],
    ["absent", "Absent"],
    ["weekly_off", "Week off"],
    ["holiday", "Holiday"],
    ["on_leave", "On leave"],
  ];
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map(([s, label]) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className={cn("h-3 w-3 rounded border", CELL[s])} aria-hidden /> {label}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded border border-dashed border-border" aria-hidden /> Nothing stored
      </li>
      <li className="w-full sm:hidden">
        P present · A absent · W week off · H holiday · LV leave · P+ worked a week off · tags: L late, E early out
      </li>
    </ul>
  );
}
