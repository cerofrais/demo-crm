import Link from "next/link";
import { Card } from "@/components/ui";
import type { DailyBreakdown, Metric, Ranked, SeriesPoint } from "@/lib/attendance/analytics";
import type { DepartmentRow } from "@/lib/attendance/service";
import { cn } from "@/lib/utils";

/**
 * The Attendance charts: plain server-rendered SVG, so the page needs no
 * client JS and no chart library, and each mark carries a <title> for hover.
 * Colours match the status chips used in the tables (status.ts), so a colour
 * means the same thing everywhere on the page.
 */

// Tailwind needs whole class names in the source, so each tone is spelled out.
const TONE = {
  onTime: { label: "On time", stroke: "stroke-emerald-500", fill: "fill-emerald-500", dot: "bg-emerald-500" },
  late: { label: "Late", stroke: "stroke-amber-500", fill: "fill-amber-500", dot: "bg-amber-500" },
  absent: { label: "Absent", stroke: "stroke-rose-500", fill: "fill-rose-500", dot: "bg-rose-500" },
  weekOff: { label: "Week off", stroke: "stroke-slate-400", fill: "fill-slate-400", dot: "bg-slate-400" },
  onLeave: { label: "On leave", stroke: "stroke-violet-500", fill: "fill-violet-500", dot: "bg-violet-500" },
  holiday: { label: "Holiday", stroke: "stroke-sky-500", fill: "fill-sky-500", dot: "bg-sky-500" },
  noRecord: { label: "No record", stroke: "stroke-zinc-300", fill: "fill-zinc-300", dot: "bg-zinc-300" },
} as const;

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 1000) / 10 : 0);

// ---------------------------------------------------------------------------
// Daily status — one date, everybody
// ---------------------------------------------------------------------------

export function DailyDonut({ breakdown, dateLabel }: { breakdown: DailyBreakdown; dateLabel: string }) {
  const keys = ["onTime", "late", "absent", "weekOff", "onLeave", "holiday", "noRecord"] as const;
  const slices = keys.map((k) => ({ k, n: breakdown[k] })).filter((s) => s.n > 0);
  const R = 48;
  const C = 2 * Math.PI * R;
  const atWork = breakdown.onTime + breakdown.late;

  let offset = 0;
  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold">Daily status</h2>
      <p className="text-xs text-muted-foreground">{dateLabel}</p>
      <div className="mt-3 flex flex-wrap items-center gap-6">
        <svg viewBox="0 0 120 120" className="h-40 w-40 shrink-0" role="img" aria-label={`${atWork} of ${breakdown.total} at work`}>
          <circle cx="60" cy="60" r={R} fill="none" strokeWidth="16" className="stroke-secondary" />
          {slices.map(({ k, n }) => {
            const len = (n / breakdown.total) * C;
            const circle = (
              <circle
                key={k}
                cx="60"
                cy="60"
                r={R}
                fill="none"
                strokeWidth="16"
                strokeDasharray={`${len} ${C - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 60 60)"
                className={TONE[k].stroke}
              >
                <title>{`${TONE[k].label}: ${n} (${pct(n, breakdown.total)}%)`}</title>
              </circle>
            );
            offset += len;
            return circle;
          })}
          <text x="60" y="58" textAnchor="middle" className="fill-foreground text-[17px] font-semibold">
            {pct(atWork, breakdown.total)}%
          </text>
          <text x="60" y="73" textAnchor="middle" className="fill-muted-foreground text-[8px]">
            at work
          </text>
        </svg>
        <ul className="min-w-[10rem] space-y-1.5 text-sm">
          {keys
            .filter((k) => breakdown[k] > 0)
            .map((k) => (
              <li key={k} className="flex items-center gap-2">
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", TONE[k].dot)} aria-hidden />
                <span className="flex-1">{TONE[k].label}</span>
                <span className="tabular-nums font-medium">{breakdown[k]}</span>
                <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                  {pct(breakdown[k], breakdown.total)}%
                </span>
              </li>
            ))}
          {breakdown.total === 0 && <li className="text-muted-foreground">No employees.</li>}
        </ul>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Monthly status — one month, a bar per day
// ---------------------------------------------------------------------------

const METRIC_TONE: Record<Metric, { fill: string; label: string }> = {
  present: { fill: "fill-emerald-500", label: "Present" },
  absent: { fill: "fill-rose-500", label: "Absent" },
  late: { fill: "fill-amber-500", label: "Late arrivals" },
  earlyOut: { fill: "fill-sky-500", label: "Early out" },
};

/** 0..max rounded up to a number with five whole-number gridline steps. */
function niceMax(v: number): number {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((f) => f * p >= v) ?? 10) * p;
}

export function MonthlyChart({
  series,
  metric,
  monthLabel,
  controls,
}: {
  series: SeriesPoint[];
  metric: Metric;
  monthLabel: string;
  /** The month / metric pickers, drawn in the card's header. */
  controls?: React.ReactNode;
}) {
  const W = 640, H = 240, L = 34, R = 8, T = 10, B = 28;
  const plotW = W - L - R, plotH = H - T - B;
  const max = niceMax(Math.max(0, ...series.map((p) => p[metric])));
  const slot = plotW / series.length;
  const barW = slot * 0.68;
  const y = (v: number) => T + plotH - (v / max) * plotH;
  const recordedDays = series.filter((p) => p.recorded > 0).length;
  const tone = METRIC_TONE[metric];

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">
            {tone.label} · {monthLabel}
          </h2>
          <p className="text-xs text-muted-foreground">
            People per day. Days with no stored data are left blank rather than drawn as zero.
          </p>
        </div>
        {controls}
      </div>
      {recordedDays === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Nothing is stored for {monthLabel} yet.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label={`${tone.label} per day, ${monthLabel}`}>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const v = (max / 5) * i;
            return (
              <g key={i}>
                <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth="1" />
                <text x={L - 5} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[9px]">
                  {v}
                </text>
              </g>
            );
          })}
          {series.map((p, i) => {
            const x = L + i * slot + (slot - barW) / 2;
            const v = p[metric];
            return (
              <g key={p.date}>
                {p.recorded === 0 ? (
                  <rect x={x} y={T + plotH - 2} width={barW} height={2} className="fill-border" />
                ) : (
                  <rect x={x} y={y(v)} width={barW} height={Math.max(0, T + plotH - y(v))} rx="1.5" className={tone.fill}>
                    <title>{`${p.day} ${monthLabel.split(" ")[0]}: ${v} ${tone.label.toLowerCase()} (of ${p.recorded})`}</title>
                  </rect>
                )}
                {(p.day === 1 || p.day % 5 === 0) && (
                  <text x={x + barW / 2} y={H - 10} textAnchor="middle" className="fill-muted-foreground text-[9px]">
                    {p.day}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// By department — one date
// ---------------------------------------------------------------------------

export function DepartmentBreakdown({ rows, dateLabel }: { rows: DepartmentRow[]; dateLabel: string }) {
  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold">By department</h2>
      <p className="text-xs text-muted-foreground">{dateLabel}</p>
      <ul className="mt-3 space-y-3">
        {rows.map((d) => {
          const onTime = d.present - d.late;
          const seg = (n: number, cls: string, label: string) =>
            n > 0 ? (
              <div className={cls} style={{ width: `${pct(n, d.total)}%` }} title={`${label}: ${n}`} />
            ) : null;
          return (
            <li key={d.name}>
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">{d.name}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {d.present}/{d.total} at work
                  {d.late > 0 && <span className="text-amber-600"> · {d.late} late</span>}
                  {d.absent > 0 && <span className="text-rose-600"> · {d.absent} absent</span>}
                </span>
              </div>
              <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-secondary">
                {seg(onTime, "bg-emerald-500", "On time")}
                {seg(d.late, "bg-amber-500", "Late")}
                {seg(d.absent, "bg-rose-500", "Absent")}
                {seg(d.other, "bg-zinc-300", "Week off, leave or no record")}
              </div>
            </li>
          );
        })}
        {rows.length === 0 && <li className="text-sm text-muted-foreground">No departments.</li>}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Who to look at — one month
// ---------------------------------------------------------------------------

function RankList({ title, rows, unit, tone }: { title: string; rows: Ranked[]; unit: string; tone: string }) {
  return (
    <div>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ol className="mt-1.5 space-y-1">
        {rows.map((r) => (
          <li key={r.empCode} className="flex items-baseline justify-between gap-3 text-sm">
            <Link href={`/attendance/${r.empCode}`} className="truncate hover:underline">
              {r.name}
            </Link>
            <span className={cn("shrink-0 tabular-nums font-medium", tone)}>
              {r.count} <span className="text-xs font-normal text-muted-foreground">{unit}</span>
            </span>
          </li>
        ))}
        {rows.length === 0 && <li className="text-sm text-muted-foreground">None this month.</li>}
      </ol>
    </div>
  );
}

export function AttentionLists({
  late,
  absent,
  noPunchPeople,
  monthLabel,
}: {
  late: Ranked[];
  absent: Ranked[];
  noPunchPeople: number;
  monthLabel: string;
}) {
  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold">Worth a look · {monthLabel}</h2>
      <div className="mt-3 grid gap-5 sm:grid-cols-2">
        <RankList title="Most late arrivals" rows={late} unit="days" tone="text-amber-600" />
        <RankList title="Most absences" rows={absent} unit="days" tone="text-rose-600" />
      </div>
      {noPunchPeople > 0 && (
        <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
          {noPunchPeople} {noPunchPeople === 1 ? "person has" : "people have"} no punches at all this month. TeamOffice
          counts them absent every day, so they are left out of the absence ranking — they would fill it every month.
        </p>
      )}
    </Card>
  );
}
