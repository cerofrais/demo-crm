import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/features";
import { PageHeader } from "@/components/app/page-header";
import { Card } from "@/components/ui";
import { SourceBanner } from "@/components/attendance/source-banner";
import { SyncNowButton } from "@/components/attendance/sync-now-button";
import { AttentionLists, DailyDonut, DepartmentBreakdown, MonthlyChart } from "@/components/attendance/charts";
import { METRICS } from "@/lib/attendance/analytics";
import { getAttendanceAnalytics, getAttendanceView } from "@/lib/attendance/service";
import { STATUS_CLASS, STATUS_LABEL } from "@/lib/attendance/status";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Wall-clock time as stored (IST clock kept as a UTC instant) — see
 *  clockToDate in lib/attendance/sync.ts. */
const clock = (d: Date | null) => (d ? d.toISOString().slice(11, 16) : "—");

function StatCard({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold", tone)}>{value}</p>
    </Card>
  );
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: { date?: string; department?: string; month?: string; metric?: string; tab?: string };
}) {
  // A switched-off feature does not exist here — not a redirect, a 404.
  if (!isFeatureEnabled("attendance")) notFound();
  const session = await auth();
  if (!session?.user) redirect("/login");
  const roles = session.roles ?? [];
  if (!can(roles, "reports.allStaff")) redirect("/leads");

  const dept = Number(searchParams.department);
  const view = await getAttendanceView({
    date: searchParams.date,
    departmentId: Number.isInteger(dept) && dept > 0 ? dept : null,
  });
  const canSync = can(roles, "leads.manage");
  const analytics = await getAttendanceAnalytics({
    date: view.date,
    month: searchParams.month,
    metric: searchParams.metric,
    departmentId: Number.isInteger(dept) && dept > 0 ? dept : null,
  });
  const longDate = (ymd: string) =>
    new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const monthLabel = new Date(`${analytics.month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const deptParam = Number.isInteger(dept) && dept > 0 ? String(dept) : "";
  const tab = searchParams.tab === "unknown" ? "unknown" : "attendance";
  // Tabs are plain links that keep the filters, so switching never loses the date.
  const tabHref = (t: "attendance" | "unknown") => {
    const q = new URLSearchParams({ date: view.date });
    if (deptParam) q.set("department", deptParam);
    if (searchParams.month) q.set("month", searchParams.month);
    if (searchParams.metric) q.set("metric", searchParams.metric);
    if (t === "unknown") q.set("tab", "unknown");
    return `/attendance?${q.toString()}`;
  };

  return (
    <div>
      <PageHeader
        title="Attendance"
        subtitle="Who is in, late or absent — mirrored from TeamOffice, the clock-in system the team already uses."
      >
        {canSync && <SyncNowButton />}
      </PageHeader>

      <div className="space-y-4 p-4 md:p-6">
        <SourceBanner source={view.source} showError={canSync} />

        <nav className="flex gap-1 border-b border-border" aria-label="Attendance views">
          {(
            [
              { key: "attendance", label: "Attendance", count: view.rows.length },
              { key: "unknown", label: "Unknown", count: view.unknownRows.length },
            ] as const
          ).map((t) => (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
                tab === t.key
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
              <span className="ml-1.5 rounded-full bg-secondary px-2 py-0.5 text-xs tabular-nums text-secondary-foreground">
                {t.count}
              </span>
            </Link>
          ))}
        </nav>

        {/* A plain GET form: no client JS needed for filtering. */}
        <form className="flex flex-wrap items-end gap-3" method="get">
          {tab === "unknown" && <input type="hidden" name="tab" value="unknown" />}
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">Date</span>
            <input
              type="date"
              name="date"
              defaultValue={view.date}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted-foreground">Department</span>
            <select
              name="department"
              defaultValue={Number.isInteger(dept) && dept > 0 ? String(dept) : ""}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm"
            >
              <option value="">All departments</option>
              {view.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="h-9 rounded-md border border-border bg-background px-4 text-sm font-medium hover:bg-secondary"
          >
            Show
          </button>
          {!view.isToday && (
            <Link href="/attendance" className="text-sm text-primary underline-offset-2 hover:underline">
              Back to today
            </Link>
          )}
        </form>

        {tab === "unknown" ? (
          <>
        <Card className="overflow-x-auto">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">Unknown · {longDate(view.date)}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Nothing usable was reported for these people on this date — “nothing was reported”, not “absent”. They are
              left out of every count, percentage and chart on the Attendance tab.
            </p>
          </div>
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Code</th>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Department</th>
                <th className="px-4 py-2 font-medium">Last known status</th>
              </tr>
            </thead>
            <tbody>
              {view.unknownRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    Nobody is unknown for this date.
                  </td>
                </tr>
              )}
              {view.unknownRows.map((r) => (
                <tr key={r.empCode} className="border-b border-border/60 last:border-0 hover:bg-secondary/40">
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{r.empCode}</td>
                  <td className="px-4 py-2">
                    <Link href={`/attendance/${r.empCode}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.designation && <span className="ml-2 text-xs text-muted-foreground">{r.designation}</span>}
                    {r.doesNotPunch && <span className="ml-2 text-xs text-sky-700">Does not punch in</span>}
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{r.department ?? "—"}</td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {r.lastKnownDate ? longDate(r.lastKnownDate) : "Never recorded"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
          </>
        ) : (
          <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Active" value={view.counts.active} tone="text-foreground" />
          <StatCard label="Present" value={view.counts.present} tone="text-emerald-600" />
          <StatCard label="Late" value={view.counts.late} tone="text-amber-600" />
          <StatCard label="Absent" value={view.counts.absent} tone="text-rose-600" />
          <StatCard label="Week off" value={view.counts.weekOff} tone="text-slate-500" />
          <StatCard label="On leave" value={view.counts.onLeave} tone="text-violet-600" />
        </div>

        {!view.isFuture && (
          <div className="grid gap-4 lg:grid-cols-2">
            <DailyDonut breakdown={analytics.daily} dateLabel={longDate(view.date)} />
            <DepartmentBreakdown rows={analytics.departments} dateLabel={longDate(view.date)} />
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <MonthlyChart
            series={analytics.series}
            metric={analytics.metric}
            monthLabel={monthLabel}
            controls={
              <form method="get" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="date" value={view.date} />
                {deptParam && <input type="hidden" name="department" value={deptParam} />}
                <label className="text-xs text-muted-foreground">
                  <span className="mb-0.5 block">Month</span>
                  <input
                    type="month"
                    name="month"
                    defaultValue={analytics.month}
                    className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                  />
                </label>
                <label className="text-xs text-muted-foreground">
                  <span className="mb-0.5 block">Show</span>
                  <select
                    name="metric"
                    defaultValue={analytics.metric}
                    className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                  >
                    {METRICS.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="h-8 rounded-md border border-border bg-background px-3 text-sm font-medium hover:bg-secondary">
                  Update
                </button>
              </form>
            }
          />
          <AttentionLists
            late={analytics.attention.late}
            absent={analytics.attention.absent}
            noPunchPeople={analytics.attention.noPunchPeople}
            monthLabel={monthLabel}
          />
        </div>

        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Code</th>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Department</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">In</th>
                <th className="px-4 py-2 font-medium">Out</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    No employees to show. If this is a new setup, the first sync has not completed yet.
                  </td>
                </tr>
              )}
              {view.rows.map((r) => (
                <tr key={r.empCode} className="border-b border-border/60 last:border-0 hover:bg-secondary/40">
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{r.empCode}</td>
                  <td className="px-4 py-2">
                    <Link href={`/attendance/${r.empCode}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.designation && <span className="ml-2 text-xs text-muted-foreground">{r.designation}</span>}
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{r.department ?? "—"}</td>
                  <td className="px-4 py-2">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_CLASS[r.status])}>
                      {STATUS_LABEL[r.status]}
                    </span>
                    {r.late && (
                      <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                        Late
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 tabular-nums">{clock(r.inAt)}</td>
                  <td className="px-4 py-2 tabular-nums">{clock(r.outAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
          </>
        )}
      </div>
    </div>
  );
}
