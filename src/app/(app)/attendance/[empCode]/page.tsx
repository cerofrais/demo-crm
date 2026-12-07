import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/features";
import { PageHeader } from "@/components/app/page-header";
import { Card } from "@/components/ui";
import { SourceBanner } from "@/components/attendance/source-banner";
import { CalendarLegend, MonthCalendar } from "@/components/attendance/month-calendar";
import { getEmployeeMonth } from "@/lib/attendance/service";
import { clockFromMinutes, type PersonStats } from "@/lib/attendance/analytics";
import { istDate } from "@/lib/attendance/portal-client";
import { STATUS_CLASS, STATUS_LABEL, formatMinutes } from "@/lib/attendance/status";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const clock = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : "—");

/** yyyy-mm shifted by n months. */
function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const monthName = (ym: string, style: "long" | "short" = "long") =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: style, year: "numeric", timeZone: "UTC" });

function Stat({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone)}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </Card>
  );
}

const pctText = (s: PersonStats) => (s.attendancePct == null ? "—" : `${s.attendancePct}%`);

export default async function EmployeeAttendancePage({
  params,
  searchParams,
}: {
  params: { empCode: string };
  searchParams: { month?: string };
}) {
  if (!isFeatureEnabled("attendance")) notFound();
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!can(session.roles ?? [], "reports.allStaff")) redirect("/leads");

  const view = await getEmployeeMonth(params.empCode, searchParams.month);
  if (!view.employee) notFound();
  const e = view.employee;
  const s = view.stats;
  const today = istDate();
  const thisMonth = today.slice(0, 7);
  const base = `/attendance/${e.empCode}`;
  const canNext = view.month < thisMonth;
  const canPrev = view.range.first ? view.month > view.range.first : false;

  return (
    <div>
      <PageHeader
        title={e.name}
        subtitle={[e.designation, e.department, `Code ${e.empCode}`, e.active ? null : "No longer active"]
          .filter(Boolean)
          .join(" · ")}
      >
        <Link
          href="/attendance"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> All attendance
        </Link>
      </PageHeader>

      <div className="space-y-4 p-4 md:p-6">
        <SourceBanner source={view.source} />

        <div className="flex flex-wrap items-center gap-2">
          {canPrev ? (
            <Link href={`${base}?month=${shiftMonth(view.month, -1)}`} className="rounded-md border border-border p-1.5 hover:bg-secondary" aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Link>
          ) : (
            <span className="rounded-md border border-border p-1.5 opacity-30" aria-hidden><ChevronLeft className="h-4 w-4" /></span>
          )}
          <h2 className="min-w-[10rem] text-center text-base font-semibold">{monthName(view.month)}</h2>
          {canNext ? (
            <Link href={`${base}?month=${shiftMonth(view.month, 1)}`} className="rounded-md border border-border p-1.5 hover:bg-secondary" aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Link>
          ) : (
            <span className="rounded-md border border-border p-1.5 opacity-30" aria-hidden><ChevronRight className="h-4 w-4" /></span>
          )}
          {view.month !== thisMonth && (
            <Link href={base} className="ml-1 text-sm text-primary underline-offset-2 hover:underline">
              This month
            </Link>
          )}
        </div>

        {e.doesNotPunch && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              {e.name} does not use the punch devices, so days without a punch are shown as unknown rather than absent
              and are left out of these figures.
            </p>
          </div>
        )}

        {s.noPunchRecordOnly && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              TeamOffice has no punches for {e.name} this month, so it counts every day as absent. If they work
              without using the punch devices, their attendance is not being tracked there and these numbers say nothing
              about whether they came in.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <Stat
            label="Attendance"
            value={pctText(s)}
            sub={s.workingDays > 0 ? `${s.presentOnWorkingDays} of ${s.workingDays} working days` : "No working days yet"}
            tone="text-primary"
          />
          <Stat label="Present" value={s.present} tone="text-emerald-600" sub={s.workedOnOffDays > 0 ? `incl. ${s.workedOnOffDays} on a week off` : undefined} />
          <Stat label="Absent" value={s.absent} tone="text-rose-600" />
          <Stat label="Late" value={s.late} tone="text-amber-600" sub={s.present > 0 ? `of ${s.present} days in` : undefined} />
          <Stat label="Early out" value={s.earlyOut} tone="text-sky-600" />
          <Stat label="On leave" value={s.onLeave} tone="text-violet-600" />
          <Stat label="Week off" value={s.weekOff} tone="text-slate-500" sub="not counted as working days" />
          <Stat label="Holidays" value={s.holiday} tone="text-sky-600" sub="not counted as working days" />
          <Stat label="Avg in" value={clockFromMinutes(s.avgInMinutes) ?? "—"} />
          <Stat label="Avg out" value={clockFromMinutes(s.avgOutMinutes) ?? "—"} />
          <Stat label="Hours worked" value={formatMinutes(s.workedMinutes) ?? "—"} sub={s.overtimeMinutes > 0 ? `${formatMinutes(s.overtimeMinutes)} overtime` : undefined} />
          <Stat label="Days stored" value={s.recorded} sub={`in ${monthName(view.month, "short")}`} />
        </div>

        <Card className="p-4">
          <MonthCalendar month={view.month} days={view.days} today={today} />
          <CalendarLegend />
          {view.days.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              Nothing is stored for {monthName(view.month)}. History is loaded from TeamOffice&rsquo;s daily reports; a
              month from before the load, or before they joined, has no days.
            </p>
          )}
        </Card>

        {view.history.length > 1 && (
          <Card className="overflow-x-auto">
            <h2 className="px-4 pt-4 text-sm font-semibold">Month by month</h2>
            <table className="mt-2 w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Month</th>
                  <th className="px-4 py-2 font-medium">Attendance</th>
                  <th className="px-4 py-2 font-medium">Present</th>
                  <th className="px-4 py-2 font-medium">Absent</th>
                  <th className="px-4 py-2 font-medium">Late</th>
                  <th className="px-4 py-2 font-medium">Leave</th>
                  <th className="px-4 py-2 font-medium">Working days</th>
                </tr>
              </thead>
              <tbody>
                {view.history.map((h) => (
                  <tr key={h.month} className={cn("border-b border-border/60 last:border-0", h.month === view.month && "bg-secondary/40")}>
                    <td className="px-4 py-2">
                      <Link href={`${base}?month=${h.month}`} className="font-medium hover:underline">
                        {monthName(h.month, "short")}
                      </Link>
                    </td>
                    <td className="px-4 py-2 tabular-nums">{pctText(h.stats)}</td>
                    <td className="px-4 py-2 tabular-nums">{h.stats.present}</td>
                    <td className="px-4 py-2 tabular-nums">{h.stats.absent}</td>
                    <td className="px-4 py-2 tabular-nums">{h.stats.late}</td>
                    <td className="px-4 py-2 tabular-nums">{h.stats.onLeave}</td>
                    <td className="px-4 py-2 tabular-nums">{h.stats.workingDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {view.days.length > 0 && (
          <details className="group">
            <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">
              Day-by-day detail
            </summary>
            <Card className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 font-medium">Date</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">In</th>
                    <th className="px-4 py-2 font-medium">Out</th>
                    <th className="px-4 py-2 font-medium">Worked</th>
                  </tr>
                </thead>
                <tbody>
                  {view.days.map((d) => (
                    <tr key={d.date} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-2 tabular-nums">
                        {new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
                      </td>
                      <td className="px-4 py-2">
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLASS[d.status])}>
                          {d.workedOnOffDay ? "Worked on week off" : STATUS_LABEL[d.status]}
                        </span>
                        {d.late && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">Late</span>}
                        {d.earlyOut && <span className="ml-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-700">Early out</span>}
                      </td>
                      <td className="px-4 py-2 tabular-nums">{clock(d.inAt)}</td>
                      <td className="px-4 py-2 tabular-nums">{clock(d.outAt)}</td>
                      <td className="px-4 py-2 tabular-nums">{formatMinutes(d.workedMinutes) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </details>
        )}
      </div>
    </div>
  );
}
