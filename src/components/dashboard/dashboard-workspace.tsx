"use client";

import { useEffect, useState } from "react";
import { TrendingUp, Users, Trophy, Percent } from "lucide-react";
import { Card } from "@/components/ui";
import { api } from "@/lib/client";
import { STAGES, stageLabel } from "@/lib/kanban";
import { DEFAULT_CURRENCY, formatMoney, toCurrency } from "@/lib/currency";
import type { EnquiryStage } from "@prisma/client";
import { leadSourceName } from "@/lib/lead-source";

interface PeriodStats {
  total: number;
  won: number;
  lost: number;
  byStage: { stage: EnquiryStage; count: number }[];
  bySource: { source: string; count: number }[];
  revenueByCurrency: { currency: string; total: number }[];
}

interface DashboardStats {
  week: PeriodStats;
  month: PeriodStats;
}

const PERIODS = [
  { key: "week", label: "7 days" },
  { key: "month", label: "30 days" },
] as const;

function conversionRate(s: PeriodStats): string {
  return `${s.total ? Math.round((s.won / s.total) * 100) : 0}%`;
}

/** Rupees first (almost always the whole figure), then anything else that
 *  actually has booked revenue, so a single-currency deployment reads as one
 *  plain amount. */
function bookedRevenue(s: PeriodStats): string {
  const rows = s.revenueByCurrency
    .map((r) => ({ currency: toCurrency(r.currency), total: r.total }))
    .filter((r) => r.total > 0)
    .sort((a, b) => (a.currency === DEFAULT_CURRENCY ? -1 : b.currency === DEFAULT_CURRENCY ? 1 : b.total - a.total));
  return rows.length
    ? rows.map((r) => formatMoney(r.total, r.currency)).join(" + ")
    : formatMoney(0, DEFAULT_CURRENCY);
}

const STAT_CARDS = [
  { label: "Leads", value: (s: PeriodStats) => String(s.total), icon: Users, tint: "text-brand-600" },
  { label: "Won (booked/converted)", value: (s: PeriodStats) => String(s.won), icon: Trophy, tint: "text-brand-700" },
  { label: "Conversion Rate", value: conversionRate, icon: Percent, tint: "text-indigo-600" },
  { label: "Booked Revenue", value: bookedRevenue, icon: TrendingUp, tint: "text-emerald-600" },
];

/** One breakdown row: the 30-day count as a pale bar with the 7-day count, which
 *  is part of it, drawn solid on top. */
function BreakdownRow({
  label,
  labelClassName,
  accent,
  week,
  month,
  max,
}: {
  label: string;
  labelClassName: string;
  accent: string;
  week: number;
  month: number;
  max: number;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className={`shrink-0 text-xs text-muted-foreground ${labelClassName}`}>{label}</span>
      <div className="relative h-5 flex-1 overflow-hidden rounded bg-muted">
        <div className={`absolute inset-y-0 left-0 opacity-30 ${accent}`} style={{ width: `${(month / max) * 100}%` }} />
        <div className={`absolute inset-y-0 left-0 ${accent}`} style={{ width: `${(week / max) * 100}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-sm font-medium tabular-nums">{week}</span>
      <span className="w-12 shrink-0 text-right text-sm font-medium tabular-nums">{month}</span>
    </div>
  );
}

/** Card title with a heading over each of the two count columns. */
function BreakdownHeader({ title }: { title: string }) {
  return (
    <div className="mb-4 flex items-baseline gap-3">
      <h3 className="flex-1 text-sm font-semibold text-foreground">{title}</h3>
      {PERIODS.map((p) => (
        <span key={p.key} className="w-12 shrink-0 text-right text-xs text-muted-foreground">
          {p.label}
        </span>
      ))}
    </div>
  );
}

/**
 * The last 7 days and the last 30 days, shown together — no range picker.
 * Custom date ranges live on the Reports tab.
 */
export function DashboardWorkspace() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get<DashboardStats>("/api/dashboard/stats")
      .then(setStats)
      .catch(() => setFailed(true));
  }, []);

  if (!stats) {
    return (
      <p className="p-4 text-sm text-muted-foreground md:p-6">
        {failed ? "Couldn't load the dashboard. Refresh the page to try again." : "Loading…"}
      </p>
    );
  }

  const { week, month } = stats;
  const stageCount = (p: PeriodStats, s: EnquiryStage) =>
    p.byStage.find((b) => b.stage === s)?.count ?? 0;
  const maxStage = Math.max(1, ...month.byStage.map((b) => b.count));

  // Every 7-day source is also in the 30-day list, since the ranges nest.
  const sources = month.bySource.slice().sort((a, b) => b.count - a.count);
  const maxSource = Math.max(1, ...sources.map((s) => s.count));
  const weekSourceCount = (source: string) =>
    week.bySource.find((b) => b.source === source)?.count ?? 0;

  return (
    <div className="space-y-6 p-4 md:p-6">
      {/* Stat cards. Each period gets its own line: a long money value, or two
          currencies side by side, would not fit in half a card. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {STAT_CARDS.map((card) => (
          <Card key={card.label} className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {card.label}
              </span>
              <card.icon className={`h-5 w-5 ${card.tint}`} />
            </div>
            <dl className="mt-2 space-y-1">
              {PERIODS.map((p) => (
                <div key={p.key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="shrink-0 text-xs text-muted-foreground">Last {p.label}</dt>
                  <dd className="ml-auto min-w-0 break-words text-right text-xl font-semibold tabular-nums text-foreground">
                    {card.value(stats[p.key])}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        {/* Pipeline funnel */}
        <Card className="p-5">
          <BreakdownHeader title="Pipeline by stage" />
          <div className="space-y-2.5">
            {STAGES.map((s) => (
              <BreakdownRow
                key={s.id}
                label={s.label}
                labelClassName="w-24 md:w-40"
                accent={s.accent}
                week={stageCount(week, s.id)}
                month={stageCount(month, s.id)}
                max={maxStage}
              />
            ))}
          </div>
        </Card>

        {/* Source breakdown */}
        <Card className="p-5">
          <BreakdownHeader title="Leads by source" />
          <div className="space-y-2.5">
            {sources.map((s) => (
              <BreakdownRow
                key={s.source}
                label={leadSourceName(s.source)}
                labelClassName="w-28 md:w-44"
                accent="bg-brand-500"
                week={weekSourceCount(s.source)}
                month={s.count}
                max={maxSource}
              />
            ))}
            {sources.length === 0 && (
              <p className="text-sm text-muted-foreground">No leads in the last 30 days.</p>
            )}
          </div>
          <dl className="mt-4 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
            {[
              { label: "Lost", value: (p: PeriodStats) => p.lost },
              { label: "In progress", value: (p: PeriodStats) => p.total - p.won - p.lost },
            ].map((row) => (
              <div key={row.label} className="flex gap-3">
                <dt className="flex-1">{row.label}</dt>
                {PERIODS.map((p) => (
                  <dd key={p.key} className="w-12 shrink-0 text-right font-semibold tabular-nums text-foreground">
                    {row.value(stats[p.key])}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        Counts leads created in each period, at their current stage. Solid bars are the last 7 days;
        pale bars are the last 30 days. Stage labels follow the Trē sales flow ·{" "}
        {stageLabel("new_lead")} → {stageLabel("converted")}
      </p>
    </div>
  );
}
