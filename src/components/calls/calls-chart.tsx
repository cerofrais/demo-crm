"use client";

/**
 * Calls by rep over time — the bird's-eye view above the Calls list.
 *
 * It draws exactly what the filters above it select (the same numbers as the
 * three totals), as one line per rep across the days, weeks or months, and
 * beside it each rep's total for the period. Reps are switched on and off with
 * the chips above the chart; hovering a chip picks its line out from the rest.
 * Hand-drawn like the Analytics charts, using the same axis, colours and tooltip.
 */
import * as React from "react";
import { BarChart3 } from "lucide-react";
import { Card } from "@/components/ui";
import { cn } from "@/lib/utils";
import { formatCount } from "@/lib/analytics/result";
import type { CallStats, GranularityChoice } from "@/lib/call-stats";
import { chartLines, TOTAL_KEY, type ChartLine } from "@/lib/call-chart-series";
import { axisTicks, labelStride } from "@/components/analytics/axis";
import { bucketColors, VizStyles } from "@/components/analytics/colors";
import { ChartTooltip, useTooltip, useWidth } from "@/components/analytics/chart-parts";

const CHOICES: { value: GranularityChoice; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

const H = 240;
const TOP = 16;
const BOTTOM = 30;
const AXIS = 40;

function Lines({
  stats,
  lines,
  max,
  colors,
  focus,
}: {
  stats: CallStats;
  lines: ChartLine[];
  max: number;
  colors: Map<string, string>;
  focus: string | null;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { hostRef, tip, showAt, hide } = useTooltip();
  const scroller = React.useRef<HTMLDivElement>(null);
  const [active, setActive] = React.useState<number | null>(null);

  const n = stats.buckets.length;
  const ticks = axisTicks(max, false);
  const top = ticks[ticks.length - 1];
  const plotH = H - TOP - BOTTOM;
  const y = (v: number) => TOP + plotH - (v / top) * plotH;

  const minSlot = 28;
  const room = Math.max(0, width - AXIS - 4);
  const plotWidth = Math.max(room, n * minSlot);
  const slot = n ? plotWidth / n : 0;
  const x = (i: number) => i * slot + slot / 2;
  const stride = labelStride(n, slot, Math.max(1, ...stats.buckets.map((b) => b.label.length)));
  const markers = slot >= 14;
  const colorOf = (l: ChartLine) => (l.kind === "total" ? "hsl(var(--foreground))" : colors.get(l.key));

  // A long run of columns scrolls sideways; open it at the newest end. The
  // plot only exists once the width is known, so the width is a dependency too
  // — a wide run has the same plotWidth before and after it is measured.
  React.useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [n, plotWidth, width, stats]);

  // New numbers under a pointer that has not moved would otherwise keep a stale tooltip.
  React.useEffect(() => {
    setActive(null);
    hide();
  }, [stats, lines, hide]);

  const select = (i: number, clientX: number, clientY: number) => {
    const at = Math.min(n - 1, Math.max(0, i));
    setActive(at);
    const b = stats.buckets[at];
    const rows = lines
      .filter((l) => l.counts[at] > 0)
      .sort((a, c) => c.counts[at] - a.counts[at])
      .map((l) => ({ label: l.label, value: formatCount(l.counts[at]), color: colorOf(l) }));
    showAt(clientX, clientY, b.title, rows.length ? rows : [{ label: "no calls", value: "0" }]);
  };
  const clear = () => {
    setActive(null);
    hide();
  };
  const indexAt = (e: React.PointerEvent<SVGSVGElement>) => Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / slot);

  const path = (counts: number[]) => counts.map((c, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(c)}`).join("");

  return (
    <div ref={ref}>
      {width > 0 && (
        <div ref={hostRef} className="relative">
          <div className="flex">
            {/* The count axis is its own drawing, so it stays put while the days scroll. */}
            <svg width={AXIS} height={H} aria-hidden className="shrink-0">
              {ticks.map((t) => (
                <text key={t} x={AXIS - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {formatCount(t)}
                </text>
              ))}
            </svg>
            <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto">
              <svg
                width={plotWidth + 4}
                height={H}
                tabIndex={0}
                role="group"
                aria-label="Calls per rep over time. Use the left and right arrow keys to read each point."
                className="outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onPointerMove={(e) => select(indexAt(e), e.clientX, e.clientY)}
                onPointerDown={(e) => select(indexAt(e), e.clientX, e.clientY)}
                onPointerLeave={clear}
                onBlur={clear}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  const next = (active ?? (e.key === "ArrowLeft" ? n : -1)) + (e.key === "ArrowLeft" ? -1 : 1);
                  const box = e.currentTarget.getBoundingClientRect();
                  select(next, box.left + x(Math.min(n - 1, Math.max(0, next))), box.top + TOP + 20);
                }}
              >
                {ticks.map((t) => (
                  <line key={t} x1={0} x2={plotWidth + 4} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth="1" />
                ))}
                {active != null && (
                  <line x1={x(active)} x2={x(active)} y1={TOP} y2={TOP + plotH} className="stroke-muted-foreground" strokeWidth="1" />
                )}
                {lines.map((l) => {
                  const faded = focus != null && focus !== l.key;
                  const colour = colorOf(l);
                  return (
                    <g key={l.key} opacity={faded ? 0.18 : 1} className="transition-opacity">
                      <path
                        d={path(l.counts)}
                        fill="none"
                        stroke={colour}
                        strokeWidth={focus === l.key ? 3 : 2}
                        strokeDasharray={l.kind === "total" ? "5 4" : undefined}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      {l.counts.map((c, i) =>
                        markers || i === active || n === 1 ? (
                          <circle
                            key={i}
                            cx={x(i)}
                            cy={y(c)}
                            r={i === active ? 5 : 3.5}
                            fill={colour}
                            stroke="var(--viz-surface)"
                            strokeWidth="2"
                          />
                        ) : null,
                      )}
                    </g>
                  );
                })}
                {stats.buckets.map((b, i) =>
                  // Counted back from the latest, so the newest period is always named.
                  (n - 1 - i) % stride === 0 ? (
                    <text key={b.key} x={x(i)} y={H - BOTTOM + 18} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                      {b.label}
                    </text>
                  ) : null,
                )}
              </svg>
            </div>
          </div>
          <ChartTooltip tip={tip} hostWidth={width} />
        </div>
      )}
    </div>
  );
}

/** The switches: a chip per rep (plus the total), on or off. */
function RepChips({
  stats,
  colors,
  hidden,
  showTotal,
  onToggle,
  onToggleTotal,
  onAll,
  onNone,
  onFocus,
}: {
  stats: CallStats;
  colors: Map<string, string>;
  hidden: ReadonlySet<string>;
  showTotal: boolean;
  onToggle: (key: string) => void;
  onToggleTotal: () => void;
  onAll: () => void;
  onNone: () => void;
  onFocus: (key: string | null) => void;
}) {
  const chip = "flex min-h-[32px] max-w-[16rem] items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors";
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Reps shown on the chart">
      {stats.reps.map((r) => {
        const on = !hidden.has(r.key);
        return (
          <button
            key={r.key}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(r.key)}
            onMouseEnter={() => on && onFocus(r.key)}
            onMouseLeave={() => onFocus(null)}
            onFocus={() => on && onFocus(r.key)}
            onBlur={() => onFocus(null)}
            className={cn(chip, on ? "border-border bg-background hover:bg-secondary" : "border-dashed border-border bg-transparent text-muted-foreground line-through hover:bg-secondary")}
            title={on ? `Hide ${r.label}` : `Show ${r.label}`}
          >
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: on ? colors.get(r.key) : "transparent", boxShadow: `inset 0 0 0 2px ${colors.get(r.key)}` }} />
            <span className="truncate">{r.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatCount(r.total)}</span>
          </button>
        );
      })}
      <button
        type="button"
        aria-pressed={showTotal}
        onClick={onToggleTotal}
        onMouseEnter={() => showTotal && onFocus(TOTAL_KEY)}
        onMouseLeave={() => onFocus(null)}
        className={cn(chip, showTotal ? "border-foreground bg-background hover:bg-secondary" : "border-dashed border-border bg-transparent text-muted-foreground hover:bg-secondary")}
        title="A dashed line adding up the reps that are shown"
      >
        <span aria-hidden className="w-4 shrink-0 border-t-2 border-dashed border-foreground" />
        Total
      </button>
      <span className="ml-1 flex gap-3 text-xs">
        <button type="button" onClick={onAll} className="text-primary hover:underline">All reps</button>
        <button type="button" onClick={onNone} className="text-primary hover:underline">None</button>
      </span>
    </div>
  );
}

/** Each rep's total for the period, longest first — the chart's text alternative too. */
function RepTotals({ stats, colors, hidden }: { stats: CallStats; colors: Map<string, string>; hidden: ReadonlySet<string> }) {
  const most = Math.max(1, ...stats.reps.map((r) => r.total));
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-muted-foreground">By rep</p>
      <ul className="space-y-2.5">
        {stats.reps.map((r) => (
          <li key={r.key} className={cn(hidden.has(r.key) && "opacity-40")}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-1.5">
                <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colors.get(r.key) }} />
                <span className="truncate" title={r.label}>{r.label}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatCount(r.total)}</span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-secondary">
              <div className="h-full rounded-full" style={{ width: `${(r.total / most) * 100}%`, background: colors.get(r.key) }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CallsChart({
  stats,
  loading,
  choice,
  onChoice,
}: {
  stats: CallStats | null;
  loading: boolean;
  choice: GranularityChoice;
  onChoice: (next: GranularityChoice) => void;
}) {
  const colors = React.useMemo(() => bucketColors(null, stats?.reps ?? [], 0), [stats]);
  // What is switched OFF, so a rep who turns up under a new filter is shown by default.
  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(new Set());
  const [showTotal, setShowTotal] = React.useState(false);
  const [focus, setFocus] = React.useState<string | null>(null);

  const drawn = React.useMemo(() => (stats ? chartLines(stats, hidden, showTotal) : null), [stats, hidden, showTotal]);

  const toggle = (key: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="px-4 pt-4 md:px-6">
      <Card className={cn("viz-root p-4", loading && "opacity-70")}>
        <VizStyles />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <BarChart3 className="h-4 w-4 text-muted-foreground" /> Calls by rep
            </h2>
            <p className="text-xs text-muted-foreground">
              {stats
                ? `${formatCount(stats.total)} ${stats.total === 1 ? "call" : "calls"} with the filters above, by ${stats.granularity}${choice === "auto" ? " (auto)" : ""}${stats.granularity === "week" ? " — weeks start on Monday" : ""}`
                : "Loading…"}
            </p>
          </div>
          <div role="group" aria-label="Column width" className="flex overflow-hidden rounded-md border border-border text-xs">
            {CHOICES.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={choice === c.value}
                onClick={() => onChoice(c.value)}
                className={cn(
                  "min-h-[32px] px-3 font-medium transition-colors",
                  choice === c.value ? "bg-primary text-primary-foreground" : "bg-background hover:bg-secondary",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {stats && stats.total === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">No calls match these filters.</p>
        ) : stats && drawn ? (
          <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="min-w-0">
              <RepChips
                stats={stats}
                colors={colors}
                hidden={hidden}
                showTotal={showTotal}
                onToggle={toggle}
                onToggleTotal={() => setShowTotal((v) => !v)}
                onAll={() => setHidden(new Set())}
                onNone={() => {
                  setHidden(new Set(stats.reps.map((r) => r.key)));
                  setShowTotal(false);
                }}
                onFocus={setFocus}
              />
              {drawn.lines.length === 0 ? (
                <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height: H }}>
                  Pick a rep above to see their calls.
                </p>
              ) : (
                <Lines stats={stats} lines={drawn.lines} max={drawn.max} colors={colors} focus={focus} />
              )}
            </div>
            <RepTotals stats={stats} colors={colors} hidden={hidden} />
          </div>
        ) : null}
      </Card>
    </div>
  );
}
