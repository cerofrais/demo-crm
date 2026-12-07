"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Card, Input, Textarea } from "@/components/ui";
import { api } from "@/lib/client";

interface Settings {
  legalName: string;
  addressLines: string;
  gstin: string;
  stateName: string;
  sacCode: string;
  gstRatePct: number;
  bankDetails: string;
  invoicePrefix: string;
  footerNote: string;
  invoiceSeqFy: string;
  invoiceSeq: number;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function BillingSettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api
      .get<Settings>("/api/billing-settings")
      .then(setS)
      .catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed to load" }));
  }, []);

  if (!s) {
    return msg ? (
      <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{msg.text}</div>
    ) : (
      <div className="flex justify-center py-16 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));

  async function save() {
    if (!s) return;
    setSaving(true);
    setMsg(null);
    try {
      const { invoiceSeqFy: _fy, invoiceSeq: _seq, ...body } = s;
      void _fy;
      void _seq;
      setS(await api.put<Settings>("/api/billing-settings", body));
      setMsg({ ok: true, text: "Saved. New invoices use these details." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="max-w-3xl space-y-4 p-5">
      <div>
        <h3 className="text-sm font-semibold">Invoice details</h3>
        <p className="text-xs text-muted-foreground">
          Printed on every invoice. Changing them affects invoices as they are generated or re-sent; an invoice number, once issued, never changes.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Legal name">
          <Input value={s.legalName} onChange={(e) => set("legalName", e.target.value)} />
        </Field>
        <Field label="GSTIN">
          <Input value={s.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} />
        </Field>
        <Field label="Address">
          <Textarea rows={3} value={s.addressLines} onChange={(e) => set("addressLines", e.target.value)} />
        </Field>
        <Field label="State">
          <Input value={s.stateName} onChange={(e) => set("stateName", e.target.value)} />
        </Field>
        <Field label="GST rate (%)" hint="Charged on top of the room rate and extras, split into CGST and SGST.">
          <Input type="number" min={0} max={28} value={s.gstRatePct} onChange={(e) => set("gstRatePct", Math.round(Number(e.target.value) || 0))} />
        </Field>
        <Field label="SAC code">
          <Input value={s.sacCode} onChange={(e) => set("sacCode", e.target.value)} />
        </Field>
        <Field label="Invoice prefix" hint={`Numbers look like ${s.invoicePrefix || "INV"}/2026-27/0001 and restart each April.${s.invoiceSeq ? ` Last issued: ${s.invoiceSeq} (${s.invoiceSeqFy}).` : ""}`}>
          <Input value={s.invoicePrefix} onChange={(e) => set("invoicePrefix", e.target.value)} />
        </Field>
        <Field label="Bank details" hint="Shown at the bottom of the invoice so clients know where to pay.">
          <Textarea rows={4} value={s.bankDetails} onChange={(e) => set("bankDetails", e.target.value)} />
        </Field>
      </div>
      <Field label="Footer note">
        <Textarea rows={2} value={s.footerNote} onChange={(e) => set("footerNote", e.target.value)} />
      </Field>
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || !s.invoicePrefix.trim()}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save settings
        </Button>
        {msg && <span className={msg.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{msg.text}</span>}
      </div>
    </Card>
  );
}
