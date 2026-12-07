"use client";

/**
 * Building a question without SQL: what to count, how to break it down, which
 * leads, and how to draw it — with the answer updating beside the form.
 */
import * as React from "react";
import { Button, Dialog, Input, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client";
import { STAGES } from "@/lib/kanban";
import { ageBands, AGE_BAND_PRESETS, parseBreakpoints } from "@/lib/analytics/age-bands";
import { PRESET_LABELS } from "@/lib/analytics/date-range";
import { finishDraft, reconcile, suggestTitle, switchDataset } from "@/lib/analytics/draft";
import {
  CHART_LABELS,
  DATASET_LABELS,
  dimensionLabel,
  fixedValueLabel,
  GENDER_NAMES,
  METRIC_HELP,
  METRIC_LABELS,
  SIZE_LABELS,
  SOURCE_NAMES,
  UNKNOWN_LABELS,
} from "@/lib/analytics/labels";
import type { FilterOption, FilterOptions } from "@/lib/analytics/options";
import {
  ageBreakpointsSchema,
  CHARTS,
  CRM_MATCH_IDS,
  DATASETS,
  DATE_PRESETS,
  dimensionsFor,
  GENDER_IDS,
  MAX_LIMIT,
  metricsFor,
  MIN_LIMIT,
  minPlausibleAge,
  OCCUPANCY_IDS,
  PAYMENT_TYPE_IDS,
  PLAUSIBLE_AGE_MAX,
  SOURCE_IDS,
  splitDimensionsFor,
  UNKNOWN,
  VISIT_KIND_IDS,
  VISITOR_TYPE_IDS,
  WIDGET_SIZES,
  metricDimensionProblem,
  shapeProblems,
  widgetSchema,
  type Dimension,
  type Widget,
  type WidgetFilters,
} from "@/lib/analytics/schema";
import { MultiPick, type PickOption } from "./multi-pick";
import { useWidgetResult } from "./use-widget-result";
import { WidgetView } from "./widget-view";
import { FORM_SOURCE_OPTIONS } from "@/lib/lead-source";

const LONG_TAIL_DIMENSIONS: Dimension[] = [
  "city",
  "source",
  "campaign",
  "tag",
  "staff",
  "lost_reason",
  "nationality",
  "occupancy",
];

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {help && <span className="mt-1 block text-xs text-muted-foreground">{help}</span>}
    </label>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
      <span>{children}</span>
    </label>
  );
}

function fromData(options: FilterOption[] | undefined, unknownLabel: string): PickOption[] {
  return [
    ...(options ?? []).map((o) => ({ value: o.key, label: o.label, hint: String(o.count) })),
    { value: UNKNOWN, label: unknownLabel },
  ];
}

/** A short fixed list, named as the charts name it. */
function fixed(dim: Dimension, ids: readonly string[], withUnknown = false): PickOption[] {
  const values = withUnknown ? [...ids, UNKNOWN] : ids;
  return values.map((value) => ({ value, label: fixedValueLabel(dim, value) ?? value }));
}

/** Number inputs are strings while being typed; blank or nonsense is "no limit". */
function ageInput(value: string): number | null {
  const n = Number(value);
  return value.trim() && Number.isInteger(n) ? n : null;
}

export function WidgetBuilder({
  initial,
  isNew,
  saving,
  saveError,
  onSave,
  onClose,
}: {
  initial: Widget;
  isNew: boolean;
  saving: boolean;
  saveError: string | null;
  onSave: (widget: Widget) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = React.useState<Widget>(initial);
  const [bandText, setBandText] = React.useState(initial.ageBands.join(", "));
  const [options, setOptions] = React.useState<FilterOptions | null>(null);
  const [optionsError, setOptionsError] = React.useState<string | null>(null);

  React.useEffect(() => {
    api
      .get<FilterOptions>("/api/analytics/options")
      .then(setOptions)
      .catch((err) => setOptionsError(err instanceof Error ? err.message : "Couldn't load the filter lists."));
  }, []);

  const finished = finishDraft(draft);
  const parsed = widgetSchema.safeParse(finished);
  const bandsTyped = parseBreakpoints(bandText);
  const bandProblem = !bandsTyped
    ? "Use whole numbers separated by commas."
    : (() => {
        const r = ageBreakpointsSchema.safeParse(bandsTyped);
        return r.success ? null : r.error.issues[0].message;
      })();
  const problems = [
    ...(parsed.success ? [] : Array.from(new Set(parsed.error.issues.map((i) => i.message)))),
    ...(bandProblem ? [bandProblem] : []),
  ];
  const valid = parsed.success && !bandProblem;

  // Preview what would be saved, a moment after the last change.
  const preview = useWidgetResult(valid ? parsed.data : null, 0, 400);

  const set = (patch: Partial<Widget>) => setDraft((d) => ({ ...d, ...patch }));
  const setShape = (patch: Partial<Widget>) => setDraft((d) => reconcile({ ...d, ...patch }));
  const setFilters = (patch: Partial<WidgetFilters>) => setDraft((d) => ({ ...d, filters: { ...d.filters, ...patch } }));

  const f = draft.filters;
  const visits = draft.dataset === "visits";
  const youngest = minPlausibleAge(draft.dataset);
  const cityOptions = visits ? options?.visitCities : options?.cities;
  const age = f.age ?? { min: null, max: null, includeUnknown: false };
  const usesAge = draft.groupBy === "age_group" || draft.splitBy === "age_group";
  const usesLongTail = [draft.groupBy, draft.splitBy].some((d) => d && LONG_TAIL_DIMENSIONS.includes(d));
  const presetId = AGE_BAND_PRESETS.find((p) => p.breakpoints.join() === draft.ageBands.join())?.id ?? "custom";

  function setBands(text: string) {
    setBandText(text);
    const values = parseBreakpoints(text);
    if (values && ageBreakpointsSchema.safeParse(values).success) set({ ageBands: values });
  }

  return (
    <Dialog open onClose={onClose} title={isNew ? "Add a widget" : "Edit widget"} className="md:h-[88dvh] md:max-w-6xl">
      <div className="flex min-h-full flex-col lg:h-full">
        <div className="flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row">
          {/* ---- the question ---- */}
          <div className="space-y-4 p-4 lg:w-[22rem] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-border">
            <Field
              label="About"
              help={visits ? "Who has come to stay, from the front office's guest list." : "Enquiries in the sales pipeline."}
            >
              <Select
                value={draft.dataset}
                onChange={(e) => setDraft((d) => switchDataset(d, e.target.value as Widget["dataset"]))}
              >
                {DATASETS.map((d) => (
                  <option key={d} value={d}>
                    {DATASET_LABELS[d]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="What to count" help={METRIC_HELP[draft.metric]}>
              <Select value={draft.metric} onChange={(e) => setShape({ metric: e.target.value as Widget["metric"] })}>
                {metricsFor(draft.dataset).map((m) => (
                  <option key={m} value={m}>
                    {METRIC_LABELS[m]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Group by">
              <Select
                value={draft.groupBy ?? ""}
                onChange={(e) => setShape({ groupBy: (e.target.value || null) as Widget["groupBy"] })}
              >
                <option value="">Nothing — just one number</option>
                {dimensionsFor(draft.dataset).map((d) => (
                  <option key={d} value={d} disabled={Boolean(metricDimensionProblem(draft.metric, d))}>
                    {dimensionLabel(d, draft.dataset)}
                  </option>
                ))}
              </Select>
            </Field>

            {draft.groupBy && (
              <Field label="Split each group by (optional)">
                <Select
                  value={draft.splitBy ?? ""}
                  onChange={(e) => setShape({ splitBy: (e.target.value || null) as Widget["splitBy"] })}
                >
                  <option value="">No split</option>
                  {splitDimensionsFor(draft.dataset).map((d) => (
                    <option key={d} value={d} disabled={d === draft.groupBy || Boolean(metricDimensionProblem(draft.metric, d))}>
                      {dimensionLabel(d, draft.dataset)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}

            {draft.groupBy && (
              <fieldset>
                <legend className="mb-1 text-xs font-medium text-muted-foreground">Show as</legend>
                <div className="flex flex-wrap gap-1.5">
                  {CHARTS.filter((c) => c !== "number").map((c) => {
                    const why = shapeProblems({ ...draft, chart: c })[0];
                    return (
                      <button
                        key={c}
                        type="button"
                        disabled={Boolean(why)}
                        title={why}
                        aria-pressed={draft.chart === c}
                        onClick={() => set({ chart: c })}
                        className={cn(
                          "min-h-[40px] rounded-md border px-3 text-xs font-medium disabled:opacity-40 lg:min-h-[32px]",
                          draft.chart === c ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary",
                        )}
                      >
                        {CHART_LABELS[c]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            {usesAge && (
              <div className="space-y-2 rounded-md border border-border p-3">
                <Field label="Age groups">
                  <Select
                    value={presetId}
                    onChange={(e) => {
                      const preset = AGE_BAND_PRESETS.find((p) => p.id === e.target.value);
                      if (preset) setBands(preset.breakpoints.join(", "));
                    }}
                  >
                    {AGE_BAND_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                    <option value="custom" disabled>
                      My own
                    </option>
                  </Select>
                </Field>
                <Field label="A new group starts at these ages">
                  <Input value={bandText} onChange={(e) => setBands(e.target.value)} inputMode="numeric" />
                </Field>
                <p className="text-xs text-muted-foreground">
                  {bandProblem ?? ageBands(draft.ageBands, youngest).map((b) => b.label).join(" · ")}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Which {draft.dataset}
              </h3>
              <Field label={visits ? "Arrived" : "Received"}>
                <Select
                  value={f.date.preset}
                  onChange={(e) => setFilters({ date: { ...f.date, preset: e.target.value as WidgetFilters["date"]["preset"] } })}
                >
                  {DATE_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {PRESET_LABELS[p]}
                    </option>
                  ))}
                </Select>
              </Field>
              {f.date.preset === "custom" && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="From">
                    <Input
                      type="date"
                      value={f.date.from ?? ""}
                      onChange={(e) => setFilters({ date: { ...f.date, from: e.target.value || undefined } })}
                    />
                  </Field>
                  <Field label="To">
                    <Input
                      type="date"
                      value={f.date.to ?? ""}
                      onChange={(e) => setFilters({ date: { ...f.date, to: e.target.value || undefined } })}
                    />
                  </Field>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Field label="Youngest age">
                  <Input
                    type="number"
                    min={youngest}
                    max={PLAUSIBLE_AGE_MAX}
                    placeholder="Any"
                    value={age.min ?? ""}
                    onChange={(e) => setFilters({ age: { ...age, min: ageInput(e.target.value) } })}
                  />
                </Field>
                <Field label="Oldest age">
                  <Input
                    type="number"
                    min={youngest}
                    max={PLAUSIBLE_AGE_MAX}
                    placeholder="Any"
                    value={age.max ?? ""}
                    onChange={(e) => setFilters({ age: { ...age, max: ageInput(e.target.value) } })}
                  />
                </Field>
              </div>
              {(age.min != null || age.max != null) && (
                <Check checked={age.includeUnknown} onChange={(v) => setFilters({ age: { ...age, includeUnknown: v } })}>
                  Also keep {draft.dataset} whose age is unknown
                </Check>
              )}

              {optionsError && <p className="text-xs text-destructive">{optionsError}</p>}
              <MultiPick
                label="Gender"
                options={[...GENDER_IDS.map((g) => ({ value: g, label: GENDER_NAMES[g] })), { value: UNKNOWN, label: UNKNOWN_LABELS.gender }]}
                selected={f.genders ?? []}
                onChange={(v) => setFilters({ genders: v as WidgetFilters["genders"] })}
              />
              <MultiPick
                label="City"
                options={fromData(cityOptions, UNKNOWN_LABELS.city)}
                selected={f.cities ?? []}
                onChange={(v) => setFilters({ cities: v })}
                note={options ? "Spelled as typed on the guest record." : "Loading…"}
              />
              <MultiPick
                label={visits ? "First lead source" : "Lead source"}
                options={[
                  ...SOURCE_IDS.map((s) => ({ value: s, label: s === "website_form" ? "Website (all forms)" : SOURCE_NAMES[s] })),
                  ...FORM_SOURCE_OPTIONS.map(([value, label]) => ({ value, label })),
                ]}
                selected={f.sources ?? []}
                onChange={(v) => setFilters({ sources: v as WidgetFilters["sources"] })}
              />

              {!visits && (
                <>
                  <MultiPick
                    label="Current stage"
                    options={STAGES.map((s) => ({ value: s.id, label: s.label }))}
                    selected={f.stages ?? []}
                    onChange={(v) => setFilters({ stages: v as WidgetFilters["stages"] })}
                  />
                  <MultiPick
                    label="Campaign"
                    options={fromData(options?.campaigns, UNKNOWN_LABELS.campaign)}
                    selected={f.campaigns ?? []}
                    onChange={(v) => setFilters({ campaigns: v })}
                  />
                  <MultiPick
                    label="Tag"
                    options={fromData(options?.tags, UNKNOWN_LABELS.tag)}
                    selected={f.tags ?? []}
                    onChange={(v) => setFilters({ tags: v })}
                    note="Leads with any of the ticked tags."
                  />
                  <MultiPick
                    label="Assigned to"
                    options={fromData(options?.staff, UNKNOWN_LABELS.staff)}
                    selected={f.staff ?? []}
                    onChange={(v) => setFilters({ staff: v })}
                  />
                  {draft.groupBy !== "lost_reason" && draft.splitBy !== "lost_reason" && (
                    <Check checked={draft.excludeLost} onChange={(v) => set({ excludeLost: v })}>
                      Leave out Lost / Dead (deleted leads too)
                    </Check>
                  )}
                  <Check checked={draft.includeNonLeads} onChange={(v) => set({ includeNonLeads: v })}>
                    Also count Non-Leads (spam, vendors, wrong numbers)
                  </Check>
                </>
              )}

              {visits && (
                <>
                  <MultiPick
                    label="Payment type"
                    options={fixed("payment_type", PAYMENT_TYPE_IDS, true)}
                    selected={f.paymentTypes ?? []}
                    onChange={(v) => setFilters({ paymentTypes: v as WidgetFilters["paymentTypes"] })}
                  />
                  <MultiPick
                    label="Occupancy"
                    options={
                      options
                        ? fromData(options.occupancies, UNKNOWN_LABELS.occupancy)
                        : fixed("occupancy", OCCUPANCY_IDS, true)
                    }
                    selected={f.occupancies ?? []}
                    onChange={(v) => setFilters({ occupancies: v })}
                  />
                  <MultiPick
                    label="Nationality"
                    options={fromData(options?.nationalities, UNKNOWN_LABELS.nationality)}
                    selected={f.nationalities ?? []}
                    onChange={(v) => setFilters({ nationalities: v })}
                  />
                  <MultiPick
                    label="Day or overnight"
                    options={fixed("visit_kind", VISIT_KIND_IDS)}
                    selected={f.visitKinds ?? []}
                    onChange={(v) => setFilters({ visitKinds: v as WidgetFilters["visitKinds"] })}
                  />
                  <MultiPick
                    label="New or repeat"
                    options={fixed("visitor_type", VISITOR_TYPE_IDS, true)}
                    selected={f.visitorTypes ?? []}
                    onChange={(v) => setFilters({ visitorTypes: v as WidgetFilters["visitorTypes"] })}
                  />
                  <MultiPick
                    label="CRM guest match"
                    options={fixed("crm_match", CRM_MATCH_IDS)}
                    selected={f.crmMatch ?? []}
                    onChange={(v) => setFilters({ crmMatch: v as WidgetFilters["crmMatch"] })}
                  />
                  <Check checked={draft.includeUpcoming} onChange={(v) => set({ includeUpcoming: v })}>
                    Include upcoming arrivals (after today)
                  </Check>
                  <Check checked={draft.includeNoShows} onChange={(v) => set({ includeNoShows: v })}>
                    Include people who didn&apos;t arrive
                  </Check>
                </>
              )}
            </div>
          </div>

          {/* ---- the answer ---- */}
          <div className="min-w-0 space-y-3 border-t border-border bg-muted/40 p-4 lg:flex-1 lg:overflow-y-auto lg:border-t-0">
            <Field label="Title">
              <Input
                value={draft.title}
                maxLength={120}
                placeholder={suggestTitle(draft)}
                onChange={(e) => set({ title: e.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Size on the dashboard">
                <Select value={draft.size} onChange={(e) => set({ size: e.target.value as Widget["size"] })}>
                  {WIDGET_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {SIZE_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              {usesLongTail && (
                <Field label="Groups shown before “Other”">
                  <Input
                    type="number"
                    min={MIN_LIMIT}
                    max={MAX_LIMIT}
                    value={Number.isNaN(draft.limit) ? "" : draft.limit}
                    onChange={(e) => set({ limit: e.target.value === "" ? NaN : Math.trunc(Number(e.target.value)) })}
                  />
                </Field>
              )}
            </div>

            <div className="viz-root rounded-xl border border-border bg-card p-4" aria-live="polite">
              <p className="mb-2 text-xs text-muted-foreground">
                Preview
                {valid && preview.answered && ` · ${preview.answered.result.rangeLabel}`}
                {preview.loading && " · updating…"}
              </p>
              {!valid && (
                <ul className="space-y-1 py-4 text-sm text-muted-foreground">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              {valid && preview.error && (
                <p className="py-4 text-sm text-destructive" role="alert">
                  {preview.error}
                </p>
              )}
              {valid && preview.answered && (
                <div className={cn("transition-opacity", preview.loading && "opacity-60")}>
                  <WidgetView widget={preview.answered.widget} result={preview.answered.result} />
                </div>
              )}
              {valid && !preview.answered && !preview.error && (
                <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
              )}
            </div>
          </div>
        </div>

        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-4 py-3">
          {saveError && (
            <p className="mr-auto text-sm text-destructive" role="alert">
              {saveError}
            </p>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid || saving} onClick={() => parsed.success && onSave(parsed.data)}>
            {saving ? "Saving…" : isNew ? "Add to dashboard" : "Save widget"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
