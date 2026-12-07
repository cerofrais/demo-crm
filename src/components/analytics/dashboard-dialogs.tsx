"use client";

import * as React from "react";
import { Button, Dialog, Input, Select } from "@/components/ui";

export interface DashboardForm {
  name: string;
  description: string;
  template: "blank" | "starter";
}

/** Create a dashboard, or rename one. */
export function DashboardFormDialog({
  mode,
  initial,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  mode: "create" | "rename";
  initial: DashboardForm;
  busy: boolean;
  error: string | null;
  onSubmit: (form: DashboardForm) => void;
  onClose: () => void;
}) {
  const [form, setForm] = React.useState(initial);
  return (
    <Dialog open onClose={onClose} title={mode === "create" ? "New dashboard" : "Rename dashboard"}>
      <form
        className="space-y-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (form.name.trim()) onSubmit(form);
        }}
      >
        <label className="block text-xs font-medium text-muted-foreground">
          Name
          <Input className="mt-1" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="block text-xs font-medium text-muted-foreground">
          What it is for (optional)
          <Input
            className="mt-1"
            value={form.description}
            maxLength={300}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        {mode === "create" && (
          <label className="block text-xs font-medium text-muted-foreground">
            Start with
            <Select
              className="mt-1"
              value={form.template}
              onChange={(e) => setForm({ ...form, template: e.target.value as DashboardForm["template"] })}
            >
              <option value="blank">An empty dashboard</option>
              <option value="starter">The ready-made widgets (leads and visits)</option>
            </Select>
          </label>
        )}
        <p className="text-xs text-muted-foreground">Dashboards are shared with everyone who can open Analytics.</p>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !form.name.trim()}>
            {busy ? "Saving…" : mode === "create" ? "Create" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onClose={onClose} title={title}>
      <div className="space-y-3 p-4">
        <p className="break-words text-sm">{message}</p>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? "Working…" : confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
