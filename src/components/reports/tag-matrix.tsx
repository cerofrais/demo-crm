"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2, Printer } from "lucide-react";
import { Button, Card, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { formatTag, sortTags, type TagCategory } from "@/lib/lead-tags";
import { matrixTable, tagLeadCounts, withoutTags, type TaggedMatrixRow } from "@/lib/source-matrix";
import { cn, formatIST } from "@/lib/utils";
import { SourceStageMatrix } from "./source-stage-matrix";
import { ReportsTabs } from "./reports-tabs";

const PERIOD_LABEL: Record<string, string> = {
  day: "Last 24 hours",
  week: "Last 7 days",
  month: "Last 30 days",
  all: "All time",
};

const GROUPS: { name: string; categories: TagCategory[] }[] = [
  { name: "Age", categories: ["age"] },
  { name: "Revisit and foreign", categories: ["revisit", "foreign"] },
  { name: "Source", categories: ["source"] },
  { name: "Campaign", categories: ["campaign"] },
  { name: "WhatsApp number", categories: ["whatsapp"] },
  { name: "Other tags", categories: ["custom", "blocked"] },
];

/**
 * The source x stage matrix with every tag counted until it is removed. A
 * removed tag takes its leads out of the numbers.
 */
export function TagMatrix() {
  const [period, setPeriod] = useState("week");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [rows, setRows] = useState<TaggedMatrixRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");

  const isCustom = period === "custom";
  const customRangeReady = isCustom && !!customStart && !!customEnd && customStart <= customEnd;

  useEffect(() => {
    if (isCustom && !customRangeReady) return;
    let stale = false;
    setLoading(true);
    setError(null);
    const range = isCustom ? `startDate=${customStart}&endDate=${customEnd}` : `period=${period}`;
    api
      .get<TaggedMatrixRow[]>(`/api/reports/source-stage-matrix?by=tags&${range}`)
      .then((data) => !stale && setRows(data))
      .catch((e) => {
        if (stale) return;
        setRows([]);
        setError(e instanceof Error ? e.message : "Couldn't load the report.");
      })
      .finally(() => !stale && setLoading(false));
    return () => {
      stale = true;
    };
  }, [period, isCustom, customRangeReady, customStart, customEnd]);

  const counts = useMemo(() => tagLeadCounts(rows), [rows]);
  const shown = useMemo(() => withoutTags(rows, removed), [rows, removed]);
  const all = rows.reduce((sum, r) => sum + r.count, 0);
  const counted = shown.reduce((sum, r) => sum + r.count, 0);
  const removedNames = sortTags([...removed]).map((t) => formatTag(t).label);

  const q = query.trim().toLowerCase();
  // A removed tag stays listed even in a range where no lead carries it, so it
  // can be seen and put back.
  const tags = sortTags([...new Set([...counts.keys(), ...removed])]).filter(
    (t) => !q || formatTag(t).label.toLowerCase().includes(q),
  );

  function setTags(list: string[], remove: boolean) {
    setRemoved((prev) => {
      const next = new Set(prev);
      for (const t of list) {
        if (remove) next.add(t);
        else next.delete(t);
      }
      return next;
    });
  }

  function exportCsv() {
    const escapeRow = (row: (string | number)[]) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",");
    const csv = [
      escapeRow([`Source x stage matrix — ${rangeLabel}`]),
      escapeRow([`Leads counted: ${counted} of ${all}`]),
      escapeRow([`Tags removed: ${removedNames.join(", ") || "none"}`]),
      "",
      ...matrixTable(shown).map(escapeRow),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `tre-source-stage-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const rangeLabel = isCustom
    ? customRangeReady
      ? `${customStart} to ${customEnd}`
      : "Custom range"
    : (PERIOD_LABEL[period] ?? period);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <ReportsTabs active="matrix" />

      <div className="no-print flex flex-wrap items-center justify-end gap-2">
        <Select value={period} onChange={(e) => setPeriod(e.target.value)} className="w-36" aria-label="Period">
          <option value="day">Last 24 hours</option>
          <option value="week">Last 7 days</option>
          <option value="month">Last 30 days</option>
          <option value="all">All time</option>
          <option value="custom">Custom range…</option>
        </Select>
        {isCustom && (
          <>
            <Input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="w-36 lg:h-9" />
            <span className="text-xs text-muted-foreground">to</span>
            <Input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="w-36 lg:h-9" />
          </>
        )}
        <Button variant="outline" size="icon" onClick={() => window.print()} disabled={loading || all === 0} title="Print / Save as PDF">
          <Printer className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" onClick={exportCsv} disabled={loading || all === 0} title="Export as CSV">
          <Download className="h-4 w-4" />
        </Button>
      </div>

      <Card className="no-print space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Tags</h2>
          <span className="text-xs text-muted-foreground">
            Counting {counted} of {all} leads
            {removed.size > 0 && ` · ${removed.size} ${removed.size === 1 ? "tag" : "tags"} removed`}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tags…"
              aria-label="Search tags"
              className="w-44 lg:h-9"
            />
            <Button variant="outline" onClick={() => setRemoved(new Set())} disabled={removed.size === 0}>
              Restore all
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Every tag is counted to start with. Click a tag to remove it: leads carrying it drop out of the numbers, even if
          they have other tags too. Click it again to put it back.
        </p>
        {tags.length === 0 && <p className="text-xs text-muted-foreground">{q ? "No matching tags." : "No tags in this range."}</p>}
        {GROUPS.map((g) => {
          const list = tags.filter((t) => g.categories.includes(formatTag(t).category));
          if (list.length === 0) return null;
          const anyIn = list.some((t) => !removed.has(t));
          return (
            <div key={g.name}>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.name}</span>
                <button type="button" onClick={() => setTags(list, anyIn)} className="text-xs font-medium text-brand-700 hover:underline">
                  {anyIn ? "Remove" : "Restore"} {q ? "these" : "all"}
                </button>
              </div>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {list.map((t) => {
                  const f = formatTag(t);
                  const out = removed.has(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={!out}
                      onClick={() => setTags([t], !out)}
                      title={out ? `Put ${f.label} back` : `Remove ${f.label}`}
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        out ? "border border-dashed border-border text-muted-foreground line-through" : `${f.className} hover:opacity-80`,
                      )}
                    >
                      {f.label} <span className="opacity-70">{counts.get(t) ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </Card>

      {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

      <div className="print-only hidden text-sm text-muted-foreground">
        {rangeLabel} — {counted} of {all} leads
        {removedNames.length > 0 && ` — tags removed: ${removedNames.join(", ")}`} — generated{" "}
        {formatIST(new Date(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
      </div>

      <div className="print-area">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <SourceStageMatrix rows={shown} />
        )}
      </div>
    </div>
  );
}
