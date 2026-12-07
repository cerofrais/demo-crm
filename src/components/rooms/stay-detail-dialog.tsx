"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, Loader2, Mail, Trash2 } from "lucide-react";
import { Badge, Button, Dialog, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { BOOKING_PHASE_LABELS, PAYMENT_STATE_LABELS, bookingPhase } from "@/lib/stay-billing";
import { StayFormDialog } from "./stay-form-dialog";
import { StayTimesPanel } from "./stay-times-panel";
import { PAYMENT_METHODS, type RoomDTO, type StayDTO, STAY_STATUS_LABELS, TENTATIVE_BADGE, fmtDate, fmtDateTime, rupees, todayIst, toPaise } from "./shared";

interface History {
  changes: { revision: number; summary: string[]; actorName: string; at: string }[];
  notifications: { kind: string; revision: number; toEmail: string; subject: string; changes: string[]; sentByName: string; at: string }[];
}

export function StayDetailDialog({
  stayId,
  canManage,
  isAdmin = false,
  onClose,
  onChanged,
}: {
  stayId: string;
  canManage: boolean;
  /** Admins may delete a stay that has been invoiced, paid, emailed or checked in. */
  isAdmin?: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [stay, setStay] = useState<StayDTO | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editRooms, setEditRooms] = useState<RoomDTO[] | null>(null);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pay, setPay] = useState({ amount: "", date: todayIst(), method: "UPI", reference: "" });

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([api.get<StayDTO>(`/api/stays/${stayId}`), api.get<History>(`/api/stays/${stayId}/history`)]);
      setStay(s);
      setHistory(h);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, [stayId]);

  useEffect(() => {
    load();
  }, [load]);

  async function run(label: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  async function startEdit() {
    try {
      setEditRooms(await api.get<RoomDTO[]>("/api/rooms"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open the editor");
    }
  }

  if (!stay) {
    return (
      <Dialog open onClose={onClose} title="Stay" className="md:max-w-2xl">
        <div className="flex justify-center p-10 text-muted-foreground">{error ? <span className="text-destructive">{error}</span> : <Loader2 className="h-6 w-6 animate-spin" />}</div>
      </Dialog>
    );
  }

  const open = stay.status === "booked" || stay.status === "checked_in";
  const record = stay.recordOnly;
  const phase = stay.status === "booked" ? bookingPhase({ checkIn: new Date(stay.checkIn), checkOut: new Date(stay.checkOut) }, new Date()) : null;
  const statusLabel = record ? "Past stay (record)" : phase && phase !== "upcoming" ? BOOKING_PHASE_LABELS[phase].card : STAY_STATUS_LABELS[stay.status];
  const mayDelete = !stay.deleteBlocker || isAdmin;
  const unsentChanges = (history?.changes ?? []).filter((c) => c.revision > stay.notifiedRevision).flatMap((c) => c.summary);
  const first = (history?.notifications.length ?? 0) === 0;
  const sendLabel = stay.status === "cancelled" ? "Send cancellation to client" : first ? "Send confirmation & invoice" : "Send update to client";
  const nothingNew = !first && !stay.unsent;
  const sendBlock = !stay.guestEmail ? "This guest has no email address." : nothingNew ? "The client already has the latest version." : null;

  return (
    <>
      <Dialog open onClose={onClose} title={`${stay.guestName} · Room ${stay.roomCode}`} className="md:max-w-2xl">
        <div className="space-y-4 p-4 md:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="bg-secondary text-secondary-foreground">{statusLabel}</Badge>
            {stay.tentative && <Badge className={TENTATIVE_BADGE}>Tentative</Badge>}
            {!record && <Badge className="bg-secondary text-secondary-foreground">{PAYMENT_STATE_LABELS[stay.paymentState]}</Badge>}
            {stay.invoiceNumber && <span className="text-xs text-muted-foreground">Invoice {stay.invoiceNumber}</span>}
          </div>

          {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
          {notice && <div className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div>}

          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Row k="Room from" v={fmtDateTime(stay.checkIn)} />
            <Row k="Room until" v={fmtDateTime(stay.checkOut)} />
            <Row k="Nights" v={String(stay.nights)} />
            {!record && <Row k="Reference" v={stay.reference} />}
            <Row k="Occupancy" v={stay.occupancy === "double" ? `Double${stay.companionName ? ` — with ${stay.companionName}` : ""}` : "Single"} />
            {!record && (
              <>
                <Row k="Pickup" v={stay.pickupMode === "tre" ? `${fmtDateTime(stay.pickupAt)}${stay.pickupLocation ? ` · ${stay.pickupLocation}` : ""}` : "Self"} />
                <Row k="Drop" v={stay.dropMode === "tre" ? `${fmtDateTime(stay.dropAt)}${stay.dropLocation ? ` · ${stay.dropLocation}` : ""}` : "Self"} />
              </>
            )}
            <Row k="Contact" v={[stay.guestPhone, stay.guestEmail].filter(Boolean).join(" · ") || "—"} />
            {stay.note && <Row k="Note" v={stay.note} />}
          </dl>

          <StayTimesPanel
            stay={stay}
            canManage={canManage}
            busy={!!busy}
            onAction={(body, done) => run("times", () => api.post(`/api/stays/${stay.id}/action`, body), done)}
          />

          {!record && (
          <div className="rounded-md border border-border p-3">
            <div className="grid grid-cols-3 gap-2 text-center">
              <Money label="Invoice total" value={stay.totalPaise} />
              <Money label="Received" value={stay.paidPaise} />
              <Money label="Balance" value={stay.balancePaise} strong />
            </div>
            <p className="mt-1 text-center text-[11px] text-muted-foreground">
              {stay.ratePerNightPaise === 0 ? "Complimentary room" : `${rupees(stay.ratePerNightPaise)}/night × ${stay.nights}, plus GST`}
              {stay.discountPct > 0 && ` · discount ${stay.discountPct}%`}
              {stay.extras.length > 0 &&
                ` · extras: ${stay.extras.map((e) => `${e.description}${e.quantity && e.quantity > 1 ? ` ${rupees(e.amountPaise)} × ${e.quantity}` : ` ${rupees(e.amountPaise)}`}`).join(", ")}`}
            </p>
            {stay.payments.length > 0 && (
              <ul className="mt-2 space-y-1 border-t border-border pt-2 text-xs">
                {stay.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between">
                    <span>
                      {fmtDate(p.paidAt)} · {p.method}
                      {p.reference ? ` · ${p.reference}` : ""}
                    </span>
                    <span className="flex items-center gap-2">
                      {rupees(p.amountPaise)}
                      {canManage && (
                        <button
                          aria-label="Remove payment"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => confirm("Remove this payment?") && run("removepay", () => api.delete(`/api/stays/${stay.id}/payments/${p.id}`))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {canManage && stay.status !== "cancelled" && (
              <div className="mt-2 border-t border-border pt-2">
                {paying ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input className="w-28" type="number" placeholder="₹ amount" value={pay.amount} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
                    <Input className="w-36" type="date" value={pay.date} onChange={(e) => setPay((p) => ({ ...p, date: e.target.value }))} />
                    <Select className="w-36" value={pay.method} onChange={(e) => setPay((p) => ({ ...p, method: e.target.value }))}>
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </Select>
                    <Input className="w-36" placeholder="Reference" value={pay.reference} onChange={(e) => setPay((p) => ({ ...p, reference: e.target.value }))} />
                    <Button
                      size="sm"
                      disabled={busy === "pay" || toPaise(pay.amount) <= 0}
                      onClick={() =>
                        run(
                          "pay",
                          async () => {
                            await api.post(`/api/stays/${stay.id}/payments`, {
                              amountPaise: toPaise(pay.amount),
                              paidDate: pay.date,
                              method: pay.method,
                              reference: pay.reference || null,
                            });
                            setPaying(false);
                            setPay({ amount: "", date: todayIst(), method: "UPI", reference: "" });
                          },
                          "Payment recorded.",
                        )
                      }
                    >
                      Save payment
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setPaying(false)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setPaying(true)}>
                    Record payment
                  </Button>
                )}
              </div>
            )}
          </div>
          )}

          {canManage && !record && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <a href={`/api/stays/${stay.id}/invoice`} target="_blank" rel="noreferrer">
                  <Button size="sm" variant="outline" type="button">
                    <FileText className="h-3.5 w-3.5" /> View invoice
                  </Button>
                </a>
                <Button
                  size="sm"
                  disabled={!!sendBlock || busy === "send"}
                  title={sendBlock ?? undefined}
                  onClick={() => {
                    if (!confirm(`Email ${stay.guestEmail} now?${stay.status === "cancelled" ? "" : " The invoice PDF is attached."}`)) return;
                    run("send", () => api.post(`/api/stays/${stay.id}/send`, {}), "Email sent to the client.");
                  }}
                >
                  {busy === "send" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                  {sendLabel}
                </Button>
              </div>
              {sendBlock && <p className="text-xs text-muted-foreground">{sendBlock}</p>}
              {!sendBlock && unsentChanges.length > 0 && !first && (
                <div className="text-xs">
                  <div className="font-medium text-sky-800">The client hasn&apos;t been told about:</div>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {unsentChanges.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">Emails only go out when you press the button — changes alone never email the client.</p>
            </div>
          )}

          {canManage && open && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={startEdit} disabled={!!busy}>
                Change booking
              </Button>
              {stay.status === "booked" && (
                <Button variant="ghost" className="text-destructive" onClick={() => setCancelling(true)} disabled={!!busy}>
                  Cancel booking
                </Button>
              )}
            </div>
          )}

          {canManage && record && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={startEdit} disabled={!!busy}>
                Change record
              </Button>
            </div>
          )}

          {canManage && (
            <div className="border-t border-border pt-3">
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={!mayDelete || !!busy}
                title={mayDelete ? undefined : `${stay.deleteBlocker} Only an admin can delete it.`}
                onClick={() => {
                  if (!confirm(`Delete this ${record ? "record" : "stay"} for ${stay.guestName} in room ${stay.roomCode}? This cannot be undone.`)) return;
                  run("delete", async () => {
                    await api.delete(`/api/stays/${stay.id}`);
                    onClose();
                  });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete {record ? "record" : "stay"}
              </Button>
              {!mayDelete && <p className="mt-1 text-[11px] text-muted-foreground">{stay.deleteBlocker} Only an admin can delete it.</p>}
            </div>
          )}

          {cancelling && (
            <div className="space-y-2 rounded-md border border-destructive/30 p-3">
              <Input placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy === "cancel"}
                  onClick={() =>
                    run(
                      "cancel",
                      async () => {
                        await api.post(`/api/stays/${stay.id}/action`, { action: "cancel", reason });
                        setCancelling(false);
                      },
                      "Booking cancelled and the room is free.",
                    )
                  }
                >
                  Confirm cancellation
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setCancelling(false)}>
                  Keep booking
                </Button>
              </div>
            </div>
          )}

          {history && (history.notifications.length > 0 || history.changes.length > 0) && (
            <details className="text-xs">
              <summary className="cursor-pointer font-medium text-muted-foreground">History</summary>
              <div className="mt-2 space-y-3">
                {history.notifications.length > 0 && (
                  <div>
                    <div className="mb-1 font-medium">Emails sent to the client</div>
                    <ul className="space-y-1 text-muted-foreground">
                      {history.notifications.map((n, i) => (
                        <li key={i}>
                          {fmtDateTime(n.at)} · {n.kind} to {n.toEmail} by {n.sentByName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <div className="mb-1 font-medium">Changes</div>
                  <ul className="space-y-1 text-muted-foreground">
                    {history.changes.map((c, i) => (
                      <li key={i}>
                        {fmtDateTime(c.at)} · {c.summary.join("; ")} — {c.actorName}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </details>
          )}
        </div>
      </Dialog>

      {editRooms && (
        <StayFormDialog
          rooms={editRooms}
          stay={stay}
          onClose={() => setEditRooms(null)}
          onSaved={async () => {
            setEditRooms(null);
            setNotice("Booking updated. The client has not been emailed — use Send update when you are ready.");
            await load();
            onChanged();
          }}
        />
      )}
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 text-muted-foreground">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}

function Money({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={strong ? "text-lg font-semibold text-brand-700" : "text-base font-semibold"}>{rupees(value)}</div>
    </div>
  );
}
