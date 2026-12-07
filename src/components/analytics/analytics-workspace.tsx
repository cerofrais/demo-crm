"use client";

/**
 * The Analytics page: the shared dashboards, and for those who may change
 * them, adding, editing and arranging widgets. Every change is saved as it is
 * made; there is no separate "save dashboard" step to forget.
 */
import * as React from "react";
import { LayoutGrid, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client";
import { STARTER_DESCRIPTION, STARTER_NAME, blankWidget } from "@/lib/analytics/templates";
import { MAX_WIDGETS, type DashboardDTO, type Widget } from "@/lib/analytics/schema";
import { VizStyles } from "./colors";
import { ConfirmDialog, DashboardFormDialog, type DashboardForm } from "./dashboard-dialogs";
import { WidgetBuilder } from "./widget-builder";
import { WidgetCard } from "./widget-card";

type Modal =
  | { kind: "create" }
  | { kind: "rename" }
  | { kind: "delete" }
  | { kind: "widget"; widget: Widget; isNew: boolean }
  | { kind: "remove"; widget: Widget }
  | null;

const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

export function AnalyticsWorkspace({ canEdit, initialId }: { canEdit: boolean; initialId: string | null }) {
  const [dashboards, setDashboards] = React.useState<DashboardDTO[] | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(initialId);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [modal, setModal] = React.useState<Modal>(null);
  const [arranging, setArranging] = React.useState(false);
  const [ignoreLost, setIgnoreLost] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [refreshKey, setRefreshKey] = React.useState(0);

  const load = React.useCallback(async () => {
    try {
      setDashboards(await api.get<DashboardDTO[]>("/api/analytics/dashboards"));
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err));
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const current = dashboards?.find((d) => d.id === selectedId) ?? dashboards?.[0] ?? null;

  function select(id: string) {
    setSelectedId(id);
    setArranging(false);
    setActionError(null);
    // So a dashboard can be bookmarked or sent to a colleague.
    window.history.replaceState(null, "", `/analytics?d=${encodeURIComponent(id)}`);
  }

  // Dialogs act on the dashboard they were opened over. If somebody else
  // deletes it meanwhile, they close rather than act on whichever shows next.
  const target = current && current.id === selectedId ? current : null;

  function open(next: Modal) {
    setActionError(null);
    if (current) setSelectedId(current.id);
    setModal(next);
  }

  /** One change at a time, with its failure shown where the change was made. */
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    try {
      await work();
      setModal(null);
    } catch (err) {
      setActionError(message(err));
      // Most failures here mean somebody else got there first.
      await load();
    } finally {
      setBusy(false);
    }
  }

  const replace = (saved: DashboardDTO) =>
    setDashboards((list) => (list ?? []).map((d) => (d.id === saved.id ? saved : d)));

  async function patch(target: DashboardDTO, change: { name?: string; description?: string | null; widgets?: Widget[] }) {
    replace(
      await api.patch<DashboardDTO>(`/api/analytics/dashboards/${encodeURIComponent(target.id)}`, {
        ...change,
        expectedUpdatedAt: target.updatedAt,
      }),
    );
  }

  const create = (form: DashboardForm) =>
    act(async () => {
      const made = await api.post<DashboardDTO>("/api/analytics/dashboards", {
        name: form.name,
        description: form.description || null,
        template: form.template,
      });
      setDashboards((list) => [...(list ?? []), made]);
      select(made.id);
    });

  const saveWidgets = (widgets: Widget[]) => {
    if (current) void act(() => patch(current, { widgets }));
  };

  function move(index: number, by: -1 | 1) {
    if (!current) return;
    const next = [...current.widgets];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    saveWidgets(next);
  }

  if (!dashboards) {
    return (
      <div className="p-4 md:p-6">
        {loadError ? (
          <p className="text-sm text-destructive" role="alert">
            {loadError}{" "}
            <button className="underline" onClick={load}>
              Try again
            </button>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading dashboards…</p>
        )}
      </div>
    );
  }

  return (
    <div className="viz-root space-y-4 p-4 md:p-6">
      <VizStyles />

      {dashboards.length > 0 && (
        <nav aria-label="Dashboards" className="flex items-center gap-2 overflow-x-auto pb-1">
          {dashboards.map((d) => (
            <button
              key={d.id}
              onClick={() => select(d.id)}
              aria-current={d.id === current?.id ? "page" : undefined}
              className={cn(
                "min-h-[40px] max-w-[16rem] shrink-0 truncate rounded-full border px-4 text-sm font-medium lg:min-h-[34px]",
                d.id === current?.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background hover:bg-secondary",
              )}
            >
              {d.name}
            </button>
          ))}
          {canEdit && (
            <Button variant="ghost" size="sm" className="h-10 shrink-0 lg:h-8" onClick={() => open({ kind: "create" })}>
              <Plus className="h-4 w-4" /> New dashboard
            </Button>
          )}
        </nav>
      )}

      {!current && (
        <Card className="mx-auto max-w-xl p-6 text-center">
          <h2 className="text-base font-semibold">No dashboards yet</h2>
          {canEdit ? (
            <>
              <p className="mt-2 text-sm text-muted-foreground">
                Start with a ready-made one — incoming leads by age group, where each age group comes from, source and city,
                and who has come to stay — then change anything you like.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button
                  disabled={busy}
                  onClick={() => create({ name: STARTER_NAME, description: STARTER_DESCRIPTION, template: "starter" })}
                >
                  {busy ? "Creating…" : "Create the starter dashboard"}
                </Button>
                <Button variant="outline" onClick={() => open({ kind: "create" })}>
                  Create my own
                </Button>
              </div>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              Nobody has made a dashboard yet. A manager or admin can create one here.
            </p>
          )}
        </Card>
      )}

      {current && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words text-base font-semibold">{current.name}</h2>
              {current.description && <p className="break-words text-sm text-muted-foreground">{current.description}</p>}
              <p className="text-xs text-muted-foreground">
                {current.updatedByName ? `Last changed by ${current.updatedByName}` : `Created by ${current.createdByName}`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {current.widgets.some((x) => x.dataset === "leads") && (
                <label
                  className="flex min-h-[36px] cursor-pointer items-center gap-2 text-sm"
                  title="Changes only what you see here; the saved widgets stay as they are."
                >
                  <input
                    type="checkbox"
                    checked={ignoreLost}
                    onChange={(e) => setIgnoreLost(e.target.checked)}
                    className="h-4 w-4 accent-[hsl(var(--primary))]"
                  />
                  Ignore Lost / Dead
                </label>
              )}
              <Button variant="outline" size="sm" onClick={() => setRefreshKey((k) => k + 1)}>
                <RefreshCw className="h-4 w-4" /> Refresh
              </Button>
              {canEdit && (
                <>
                  <Button
                    size="sm"
                    disabled={busy || current.widgets.length >= MAX_WIDGETS}
                    title={current.widgets.length >= MAX_WIDGETS ? `A dashboard holds at most ${MAX_WIDGETS} widgets` : undefined}
                    onClick={() => open({ kind: "widget", widget: blankWidget(), isNew: true })}
                  >
                    <Plus className="h-4 w-4" /> Add widget
                  </Button>
                  <Button
                    variant={arranging ? "secondary" : "outline"}
                    size="sm"
                    aria-pressed={arranging}
                    onClick={() => setArranging((v) => !v)}
                  >
                    <LayoutGrid className="h-4 w-4" /> {arranging ? "Done arranging" : "Arrange"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => open({ kind: "rename" })}>
                    <Pencil className="h-4 w-4" /> Rename
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => open({ kind: "delete" })}>
                    <Trash2 className="h-4 w-4 text-destructive" /> Delete
                  </Button>
                </>
              )}
            </div>
          </div>

          {actionError && !modal && (
            <p className="text-sm text-destructive" role="alert">
              {actionError}
            </p>
          )}
          {current.unreadable > 0 && (
            <p className="rounded-md border border-border bg-secondary px-3 py-2 text-sm" role="status">
              {current.unreadable === 1 ? "One widget" : `${current.unreadable} widgets`} on this dashboard can&apos;t be read
              by this version of the CRM and {current.unreadable === 1 ? "is" : "are"} not shown.
              {canEdit && " Changing any widget here will remove them for good."}
            </p>
          )}

          {current.widgets.length === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              This dashboard is empty.{canEdit && " Use “Add widget” to ask your first question."}
            </Card>
          ) : (
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-6 xl:grid-cols-12">
              {current.widgets.map((w, i) => (
                <WidgetCard
                  key={`${current.id}:${w.id}`}
                  widget={w}
                  ignoreLost={ignoreLost}
                  refreshKey={refreshKey}
                  onEdit={canEdit ? () => open({ kind: "widget", widget: w, isNew: false }) : undefined}
                  arrange={
                    canEdit && arranging
                      ? {
                          isFirst: i === 0,
                          isLast: i === current.widgets.length - 1,
                          busy,
                          onMove: (by) => move(i, by),
                          onResize: (size) => saveWidgets(current.widgets.map((x) => (x.id === w.id ? { ...x, size } : x))),
                          onRemove: () => open({ kind: "remove", widget: w }),
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </>
      )}

      {modal?.kind === "create" && (
        <DashboardFormDialog
          mode="create"
          initial={{ name: "", description: "", template: "blank" }}
          busy={busy}
          error={actionError}
          onSubmit={create}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "rename" && target && (
        <DashboardFormDialog
          mode="rename"
          initial={{ name: target.name, description: target.description ?? "", template: "blank" }}
          busy={busy}
          error={actionError}
          onSubmit={(form) => act(() => patch(target, { name: form.name, description: form.description || null }))}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "delete" && target && (
        <ConfirmDialog
          title="Delete dashboard?"
          message={`“${target.name}” and its ${target.widgets.length} widget${target.widgets.length === 1 ? "" : "s"} will be deleted for everyone. This can't be undone. No lead, guest or visit data is affected.`}
          confirmLabel="Delete dashboard"
          busy={busy}
          error={actionError}
          onConfirm={() =>
            act(async () => {
              await api.delete(`/api/analytics/dashboards/${encodeURIComponent(target.id)}`);
              setDashboards((list) => (list ?? []).filter((d) => d.id !== target.id));
              setSelectedId(null);
              setArranging(false);
              window.history.replaceState(null, "", "/analytics");
            })
          }
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "remove" && target && (
        <ConfirmDialog
          title="Remove widget?"
          message={`“${modal.widget.title}” will be removed from this dashboard for everyone.`}
          confirmLabel="Remove widget"
          busy={busy}
          error={actionError}
          onConfirm={() => saveWidgets(target.widgets.filter((w) => w.id !== modal.widget.id))}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "widget" && target && (
        <WidgetBuilder
          key={modal.widget.id}
          initial={modal.widget}
          isNew={modal.isNew}
          saving={busy}
          saveError={actionError}
          onClose={() => setModal(null)}
          onSave={(saved) =>
            // Replaced in place if it is still there, added otherwise.
            saveWidgets(
              target.widgets.some((w) => w.id === saved.id)
                ? target.widgets.map((w) => (w.id === saved.id ? saved : w))
                : [...target.widgets, saved],
            )
          }
        />
      )}
    </div>
  );
}
