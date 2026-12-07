"use client";

/**
 * The charts, drawn by hand like the Attendance ones (no chart library).
 * Columns and lines are SVG at the container's real width; bars lying on their
 * side are plain boxes, so long names wrap like any other text.
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { formatCount, formatValue, type Cell, type Group, type WidgetResult } from "@/lib/analytics/result";
import { axisTicks, CHAR_PX, labelStride, wrapLabel } from "./axis";
import { bucketColors } from "./colors";
import { ChartTooltip, Legend, useTooltip, useWidth, type TipRow } from "./chart-parts";

export interface ChartProps {
  result: WidgetResult;
  bandCount: number;
}

const isTime = (r: WidgetResult) => r.groupBy === "month" || r.groupBy === "week" || r.groupBy === "weekday";

/** What a rate or an average was worked out from; empty for a plain count. */
function basisText(r: WidgetResult, c: Cell): string {
  if (r.format === "percent") return `${formatCount(c.won)} of ${formatCount(c.records)} leads`;
  if (r.format === "nights") return `from ${formatCount(c.stays)} overnight visit${c.stays === 1 ? "" : "s"}`;
  return "";
}

/** What a mark says on hover. A rate always comes with its base. */
function cellRows(r: WidgetResult, c: Cell, label: string, color?: string): TipRow[] {
  const text = [label, basisText(r, c)].filter(Boolean).join(" · ");
  return [{ label: text, value: formatValue(c.value, r.format), color }];
}

function shareText(value: number, total: number): string {
  return total > 0 ? `${Math.round((value / total) * 1000) / 10}%` : "";
}

/** The biggest thing that has to fit on the value axis. */
function maxValue(r: WidgetResult, stacked: boolean): number {
  return Math.max(
    0,
    ...r.groups.map((g) => {
      if (!r.series.length) return g.total.value ?? 0;
      const values = g.values.map((c) => c.value ?? 0);
      return stacked ? values.reduce((a, b) => a + b, 0) : Math.max(0, ...values);
    }),
  );
}

function groupColor(g: Group): string {
  return g.kind === "unknown" ? "var(--viz-unknown)" : g.kind === "other" ? "var(--viz-other)" : "var(--viz-1)";
}

/** A column with its top corners rounded and its foot flat on the baseline. */
function columnPath(x: number, y: number, w: number, h: number, round: boolean): string {
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y + h}z`;
}

// ---------------------------------------------------------------------------
// Columns, or bars on their side
// ---------------------------------------------------------------------------

/**
 * "Bar" and "stacked bar". Drawn upright when every category name fits under
 * its column; otherwise on its side, where names have a line to themselves.
 * Months and weeks stay upright and scroll sideways instead — time reads left
 * to right.
 */
export function ColumnChart({ result, bandCount, stacked }: ChartProps & { stacked: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { hostRef, tip, bind } = useTooltip();
  const n = result.groups.length;
  const seriesCount = stacked ? 1 : Math.max(1, result.series.length);
  const L = 40;
  const minSlot = Math.max(34, seriesCount * 8 + 10);
  const time = isTime(result);
  const plotWidth = Math.max(width - L - 4, time ? n * minSlot : 0);
  const slot = n ? plotWidth / n : 0;
  const labels = result.groups.map((g) => (time ? [g.label] : wrapLabel(g.label, slot - 6)));
  const upright = width > 0 && (time || (labels.every(Boolean) && slot >= minSlot));

  const colors = bucketColors(result.splitBy, result.series, bandCount);
  const ticks = axisTicks(maxValue(result, stacked), result.format === "percent");
  const top = ticks[ticks.length - 1];
  const H = 220;
  const T = 16;
  const B = 36;
  const plotH = H - T - B;
  const y = (v: number) => T + plotH - (v / top) * plotH;
  const barW = Math.max(3, Math.min(24, (slot * 0.76) / seriesCount - 2));
  const groupW = seriesCount * barW + (seriesCount - 1) * 2;
  const stride = time ? labelStride(n, slot, Math.max(...result.groups.map((g) => g.label.length))) : 1;
  const svgWidth = plotWidth + L + 4;

  // A long run of months scrolls sideways; open it at the newest end.
  const scroller = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (time && result.groupBy !== "weekday" && scroller.current) {
      scroller.current.scrollLeft = scroller.current.scrollWidth;
    }
  }, [time, upright, svgWidth, result]);

  return (
    <div ref={ref}>
      {result.series.length > 0 && <Legend items={result.series} colors={colors} />}
      {width > 0 && !upright && <SideBars result={result} bandCount={bandCount} stacked={stacked} />}
      {upright && (
        <div ref={hostRef} className="relative">
          <div className="flex">
          {/* The value axis is its own drawing, so it stays while months scroll. */}
          <svg width={L} height={H} aria-hidden className="shrink-0">
            {ticks.map((t) => (
              <text key={t} x={L - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatValue(t, result.format)}
              </text>
            ))}
          </svg>
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto">
            <svg width={svgWidth - L} height={H} viewBox={`${L} 0 ${svgWidth - L} ${H}`} role="group" aria-label="Column chart">
              {ticks.map((t) => (
                <line key={t} x1={L} x2={svgWidth} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth="1" />
              ))}
              {result.groups.map((g, i) => {
                const x0 = L + i * slot + (slot - groupW) / 2;
                let marks: React.ReactNode;
                if (stacked) {
                  let base = 0;
                  const parts = result.series
                    .map((s, j) => ({ s, cell: g.values[j] }))
                    .filter((p) => (p.cell.value ?? 0) > 0);
                  marks = parts.map(({ s, cell }, k) => {
                    const v = cell.value as number;
                    const y1 = y(base + v);
                    const full = y(base) - y1;
                    base += v;
                    // The gap between segments is surface showing through.
                    const h = Math.max(1, full - (k > 0 ? 2 : 0));
                    return (
                      <path
                        key={s.key}
                        d={columnPath(x0, y1, barW, h, k === parts.length - 1)}
                        fill={colors.get(s.key)}
                        tabIndex={0}
                        className="outline-none hover:opacity-80 focus:opacity-80"
                        aria-label={`${g.label}, ${s.label}: ${formatValue(v, result.format)}`}
                        {...bind(g.label, [
                          ...cellRows(result, cell, s.label, colors.get(s.key)),
                          { label: "Total", value: formatValue(g.total.value, result.format) },
                        ])}
                      />
                    );
                  });
                } else {
                  const cells = result.series.length ? g.values : [g.total];
                  marks = cells.map((cell, j) => {
                    const s = result.series[j];
                    const v = cell.value ?? 0;
                    const x = x0 + j * (barW + 2);
                    const color = s ? colors.get(s.key) : groupColor(g);
                    return (
                      <g key={s?.key ?? "total"}>
                        {v > 0 && <path d={columnPath(x, y(v), barW, T + plotH - y(v), true)} fill={color} />}
                        {/* The hit area is the whole height of the plot, so a
                            short column is as easy to point at as a tall one. */}
                        <rect
                          x={x - 1}
                          y={T}
                          width={barW + 2}
                          height={plotH}
                          fill="transparent"
                          tabIndex={0}
                          className="outline-none focus:stroke-ring"
                          aria-label={`${g.label}${s ? `, ${s.label}` : ""}: ${formatValue(cell.value, result.format)}`}
                          {...bind(g.label, cellRows(result, cell, s?.label ?? "", color))}
                        />
                      </g>
                    );
                  });
                }
                const total = g.total.value;
                const showValue = !result.series.length && slot >= 36 && total != null;
                return (
                  <g key={g.key}>
                    {marks}
                    {showValue && (
                      <text
                        x={L + i * slot + slot / 2}
                        y={y(total) - 5}
                        textAnchor="middle"
                        className="pointer-events-none fill-foreground text-[11px] font-medium"
                      >
                        {formatValue(total, result.format)}
                      </text>
                    )}
                    {i % stride === 0 &&
                      (labels[i] ?? [g.label]).map((line, k) => (
                        <text
                          key={k}
                          x={L + i * slot + slot / 2}
                          y={H - B + 15 + k * 13}
                          textAnchor="middle"
                          className="fill-muted-foreground text-[11px]"
                        >
                          {line}
                        </text>
                      ))}
                  </g>
                );
              })}
            </svg>
          </div>
          </div>
          <ChartTooltip tip={tip} hostWidth={width} />
        </div>
      )}
    </div>
  );
}

function SideBars({ result, bandCount, stacked }: ChartProps & { stacked: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { hostRef, tip, bind } = useTooltip();
  const colors = bucketColors(result.splitBy, result.series, bandCount);
  const max = maxValue(result, stacked) || 1;
  const percent = result.format === "percent";
  // A rate is read against 100, not against the best group.
  const scale = percent ? 100 : max;
  const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
  const wide = width >= 460;
  const grouped = !stacked && result.series.length > 0;
  const shareBase =
    !result.series.length && result.format === "count" && !result.overlapping ? (result.total.value ?? 0) : 0;

  const bar = (cell: Cell, color: string | undefined, thin: boolean, title: string, label: string) => (
    <div
      tabIndex={0}
      className={cn("flex flex-1 items-center rounded-sm outline-none hover:bg-secondary focus:bg-secondary", thin ? "h-4" : "h-6")}
      aria-label={`${title}${label ? `, ${label}` : ""}: ${formatValue(cell.value, result.format)}`}
      {...bind(title, cellRows(result, cell, label, color))}
    >
      {(cell.value ?? 0) > 0 && (
        <div
          className={cn("min-w-[2px] rounded-r", thin ? "h-2.5" : "h-4")}
          style={{ width: pct(cell.value as number), background: color }}
        />
      )}
    </div>
  );

  return (
    <div ref={ref}>
      <div ref={hostRef} className="relative">
        <ul className={cn(grouped ? "space-y-3" : "space-y-1.5")}>
          {result.groups.map((g) => (
            <li key={g.key} className={cn(wide ? "grid grid-cols-[minmax(0,11rem)_1fr] items-start gap-x-3" : "block")}>
              <div
                className={cn(
                  "break-words text-xs leading-6",
                  g.kind === "value" ? "text-foreground" : "text-muted-foreground",
                  wide ? "text-right" : "",
                )}
                title={g.label}
              >
                <span className="line-clamp-2">{g.label}</span>
              </div>
              <div className="min-w-0">
                {grouped ? (
                  result.series.map((s, j) => (
                    <div key={s.key} className="flex items-center gap-2">
                      {bar(g.values[j], colors.get(s.key), true, g.label, s.label)}
                      <span className="w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                        {formatValue(g.values[j].value, result.format)}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="flex items-center gap-2">
                    {stacked ? (
                      <div className="flex h-6 flex-1 items-center gap-0.5">
                        {result.series.map((s, j) => {
                          const cell = g.values[j];
                          if (!((cell.value ?? 0) > 0)) return null;
                          return (
                            <div
                              key={s.key}
                              tabIndex={0}
                              className="h-4 min-w-[2px] outline-none last:rounded-r hover:opacity-80 focus:opacity-80"
                              style={{ width: pct(cell.value as number), background: colors.get(s.key) }}
                              aria-label={`${g.label}, ${s.label}: ${formatValue(cell.value, result.format)}`}
                              {...bind(g.label, [
                                ...cellRows(result, cell, s.label, colors.get(s.key)),
                                { label: "Total", value: formatValue(g.total.value, result.format) },
                              ])}
                            />
                          );
                        })}
                      </div>
                    ) : (
                      bar(g.total, groupColor(g), false, g.label, shareBase ? `${shareText(g.total.value ?? 0, shareBase)} of the total` : "")
                    )}
                    <span className="shrink-0 whitespace-nowrap text-right text-xs tabular-nums">
                      <span className="font-medium">{formatValue(g.total.value, result.format)}</span>
                      {result.format !== "count" ? (
                        <span className="ml-1 text-muted-foreground">
                          of {formatCount(percent ? g.total.records : g.total.stays)}
                        </span>
                      ) : (
                        shareBase > 0 &&
                        wide && <span className="ml-1 inline-block w-11 text-muted-foreground">{shareText(g.total.value ?? 0, shareBase)}</span>
                      )}
                    </span>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
        <ChartTooltip tip={tip} hostWidth={width} />
      </div>
    </div>
  );
}

export function HorizontalBarChart({ result, bandCount }: ChartProps) {
  const colors = bucketColors(result.splitBy, result.series, bandCount);
  return (
    <div>
      {result.series.length > 0 && <Legend items={result.series} colors={colors} />}
      <SideBars result={result} bandCount={bandCount} stacked={false} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Line over time
// ---------------------------------------------------------------------------

export function LineChart({ result, bandCount }: ChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { hostRef, tip, showAt, hide } = useTooltip();
  const [active, setActive] = React.useState<number | null>(null);
  const colors = bucketColors(result.splitBy, result.series, bandCount);
  const n = result.groups.length;
  const lines = result.series.length
    ? result.series.map((s, j) => ({ key: s.key, label: s.label, color: colors.get(s.key)!, cells: result.groups.map((g) => g.values[j]) }))
    : [{ key: "total", label: "", color: "var(--viz-1)", cells: result.groups.map((g) => g.total) }];

  const max = Math.max(0, ...lines.flatMap((l) => l.cells.map((c) => c.value ?? 0)));
  const ticks = axisTicks(max, result.format === "percent");
  const top = ticks[ticks.length - 1];
  const H = 220;
  // Every label is centred on its point, so the margins have to leave room
  // for half of the first and last ones.
  const longest = Math.max(1, ...result.groups.map((g) => g.label.length));
  const halfLabel = Math.ceil((longest * CHAR_PX) / 2) + 2;
  const L = Math.max(40, halfLabel);
  const R = Math.max(14, halfLabel);
  const T = 12;
  const B = 24;
  const plotW = Math.max(0, width - L - R);
  const plotH = H - T - B;
  const x = (i: number) => (n === 1 ? L + plotW / 2 : L + (i / (n - 1)) * plotW);
  const y = (v: number) => T + plotH - (v / top) * plotH;
  const stride = labelStride(n, n > 1 ? plotW / (n - 1) : plotW, longest);
  const markers = n <= 36;

  /** A rate with no leads under it is a break in the line, not a zero. */
  const path = (cells: Cell[]) => {
    let pen = false;
    return cells
      .map((c, i) => {
        if (c.value == null) {
          pen = false;
          return "";
        }
        const cmd = pen ? "L" : "M";
        pen = true;
        return `${cmd}${x(i)},${y(c.value)}`;
      })
      .join("");
  };

  const select = (i: number, clientX: number, clientY: number) => {
    setActive(i);
    showAt(
      clientX,
      clientY,
      result.groups[i].label,
      lines.flatMap((l) => cellRows(result, l.cells[i], l.label, l.color)),
    );
  };
  const clear = () => {
    setActive(null);
    hide();
  };

  return (
    <div ref={ref}>
      {result.series.length > 0 && <Legend items={result.series} colors={colors} />}
      <div ref={hostRef} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={H}
            tabIndex={0}
            role="group"
            aria-label="Line chart. Use the left and right arrow keys to read each point."
            className="touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const raw = n === 1 ? 0 : Math.round(((e.clientX - box.left - L) / plotW) * (n - 1));
              select(Math.min(n - 1, Math.max(0, raw)), e.clientX, e.clientY);
            }}
            onPointerDown={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const raw = n === 1 ? 0 : Math.round(((e.clientX - box.left - L) / plotW) * (n - 1));
              select(Math.min(n - 1, Math.max(0, raw)), e.clientX, e.clientY);
            }}
            onPointerLeave={clear}
            onBlur={clear}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const i = Math.min(n - 1, Math.max(0, (active ?? (e.key === "ArrowLeft" ? n : -1)) + (e.key === "ArrowLeft" ? -1 : 1)));
              const box = e.currentTarget.getBoundingClientRect();
              select(i, box.left + x(i), box.top + T + 20);
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={L} x2={width - R} y1={y(t)} y2={y(t)} className="stroke-border" strokeWidth="1" />
                <text x={L - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {formatValue(t, result.format)}
                </text>
              </g>
            ))}
            {active != null && <line x1={x(active)} x2={x(active)} y1={T} y2={T + plotH} className="stroke-muted-foreground" strokeWidth="1" />}
            {lines.map((l) => (
              <g key={l.key}>
                <path d={path(l.cells)} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                {l.cells.map((c, i) =>
                  c.value != null && (markers || i === active || n === 1) ? (
                    <circle key={i} cx={x(i)} cy={y(c.value)} r={i === active ? 5 : 4} fill={l.color} stroke="var(--viz-surface)" strokeWidth="2" />
                  ) : null,
                )}
              </g>
            ))}
            {result.groups.map((g, i) =>
              // Counted back from the latest, so the newest period is always named.
              (n - 1 - i) % stride === 0 ? (
                <text key={g.key} x={x(i)} y={H - 7} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                  {g.label}
                </text>
              ) : null,
            )}
          </svg>
        )}
        <ChartTooltip tip={tip} hostWidth={width} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Donut
// ---------------------------------------------------------------------------

export function DonutChart({ result, bandCount }: ChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { hostRef, tip, bind } = useTooltip();
  const colors = bucketColors(result.groupBy, result.groups, bandCount);
  const total = result.groups.reduce((a, g) => a + (g.total.value ?? 0), 0);
  const slices = result.groups.filter((g) => (g.total.value ?? 0) > 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  const gap = slices.length > 1 ? 2 : 0;
  let offset = 0;

  return (
    <div ref={ref}>
      <div ref={hostRef} className="relative flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
        <svg viewBox="0 0 140 140" className="h-40 w-40 shrink-0" role="group" aria-label="Donut chart">
          {slices.map((g) => {
            const value = g.total.value as number;
            const length = (value / total) * C;
            const circle = (
              <circle
                key={g.key}
                cx="70"
                cy="70"
                r={R}
                fill="none"
                strokeWidth="22"
                stroke={colors.get(g.key)}
                strokeDasharray={`${Math.max(0.5, length - gap)} ${C}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 70 70)"
                tabIndex={0}
                className="outline-none hover:opacity-80 focus:opacity-80"
                aria-label={`${g.label}: ${formatCount(value)}, ${shareText(value, total)}`}
                {...bind(g.label, [{ label: shareText(value, total), value: formatCount(value), color: colors.get(g.key) }])}
              />
            );
            offset += length;
            return circle;
          })}
          <text x="70" y="70" textAnchor="middle" className="fill-foreground text-[20px] font-semibold">
            {formatCount(result.total.value ?? 0)}
          </text>
          <text x="70" y="86" textAnchor="middle" className="fill-muted-foreground text-[10px]">
            {result.unit}
          </text>
        </svg>
        <ul className="min-w-[12rem] flex-1 space-y-1 text-xs">
          {result.groups.map((g) => (
            <li key={g.key} className="flex items-center gap-2">
              <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colors.get(g.key) }} />
              <span className={cn("min-w-0 flex-1 break-words", g.kind !== "value" && "text-muted-foreground")}>{g.label}</span>
              <span className="tabular-nums font-medium">{formatValue(g.total.value, result.format)}</span>
              <span className="w-11 text-right tabular-nums text-muted-foreground">{shareText(g.total.value ?? 0, total)}</span>
            </li>
          ))}
        </ul>
        <ChartTooltip tip={tip} hostWidth={width} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One number
// ---------------------------------------------------------------------------

export function BigNumber({ result }: { result: WidgetResult }) {
  const t = result.total;
  const captions: Record<WidgetResult["metric"], string> = {
    leads: "leads received",
    guests: `distinct guests, from ${formatCount(t.records)} leads`,
    won: "leads booked or converted",
    conversion_rate: `${formatCount(t.won)} of ${formatCount(t.records)} leads booked or converted`,
    visits: "visits",
    visitors: `unique visitors, from ${formatCount(t.records)} visits`,
    guest_nights: `guest-nights, from ${formatCount(t.records)} visits`,
    avg_stay: `nights on average, ${basisText(result, t)}`,
    repeat_visitors: `repeat visitors, out of ${formatCount(t.people)} unique visitors here`,
  };
  return (
    <div className="py-2">
      <div className="break-words text-4xl font-semibold text-foreground">{formatValue(t.value, result.format)}</div>
      <div className="mt-1 text-xs text-muted-foreground">{captions[result.metric]}</div>
    </div>
  );
}
