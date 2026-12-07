"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, History, Loader2, Plus } from "lucide-react";
import { Badge, Button, Card, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { BOOKING_PHASE_LABELS, MOVEMENT_LABELS, PAYMENT_STATE_LABELS, bookingPhase } from "@/lib/stay-billing";
import { StayDetailDialog } from "./stay-detail-dialog";
import { MovementSheet } from "./movement-sheet";
import { type StayDTO, STAY_STATUS_LABELS, TENTATIVE_BADGE, fmtDateTime, rupees } from "./shared";

type Kind = keyof typeof MOVEMENT_LABELS | "sheet" | "current" | "all" | "records";

export function StaysTable({
  canManage,
  isAdmin = false,
  version,
  onChanged,
  onNewBooking,
  onRecordPast,
}: {
  canManage: boolean;
  isAdmin?: boolean;
  version: number;
  onChanged: () => void;
  onNewBooking: () => void;
  onRecordPast?: () => void;
}) {
  const [kind, setKind] = useState<Kind>("sheet");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<StayDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      // The sheet is drawn from every open booking.
      const params = new URLSearchParams({ kind: kind === "sheet" ? "current" : kind });
      if (q.trim()) params.set("q", q.trim());
      setRows(await api.get<StayDTO[]>(`/api/stays?${params}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load stays");
    }
  }, [kind, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, version, q]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="w-52">
          <option value="sheet">Movement sheet</option>
          <option value="current">Booked &amp; staying (all open)</option>
          {Object.entries(MOVEMENT_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
          <option value="all">Everything (incl. finished)</option>
          <option value="records">Past stays (records)</option>
        </Select>
        <Input placeholder="Search guest, phone, room, invoice" value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />
        <div className="ml-auto flex gap-2">
          {kind !== "current" && kind !== "all" && kind !== "records" && (
            <a href={`/api/stays/movement?kind=${kind}`}>
              <Button variant="outline" size="sm">
                <Download className="h-3.5 w-3.5" /> Download CSV
              </Button>
            </a>
          )}
          {canManage && onRecordPast && (
            <Button size="sm" variant="outline" onClick={onRecordPast}>
              <History className="h-3.5 w-3.5" /> Record past stay
            </Button>
          )}
          {canManage && (
            <Button size="sm" onClick={onNewBooking}>
              <Plus className="h-3.5 w-3.5" /> New booking
            </Button>
          )}
        </div>
      </div>

      {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

      {kind === "sheet" && rows !== null ? (
        <MovementSheet stays={rows} onOpen={setOpenId} />
      ) : (
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-2">Guest</th>
              <th className="px-3 py-2">Room</th>
              <th className="px-3 py-2">Check-in</th>
              <th className="px-3 py-2">Check-out</th>
              <th className="px-3 py-2">Pickup / drop</th>
              <th className="px-3 py-2">Payment</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows === null ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-muted-foreground">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                  Nothing in this group.
                </td>
              </tr>
            ) : (
              rows.map((s) => (
                <tr key={s.id} onClick={() => setOpenId(s.id)} className="cursor-pointer border-b border-border last:border-0 hover:bg-secondary/50">
                  <td className="px-3 py-2">
                    <div className="font-medium">{s.guestName}</div>
                    <div className="text-xs text-muted-foreground">
                      {s.guestPhone ?? "No phone"}
                      {s.companionName ? ` · with ${s.companionName}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium">{s.roomCode}</div>
                    <div className="text-xs capitalize text-muted-foreground">{s.occupancy}</div>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div>{fmtDateTime(s.checkIn)}</div>
                    <Actual stay={s} field="arrivedAt" />
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div>{fmtDateTime(s.checkOut)}</div>
                    <Actual stay={s} field="leftAt" />
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {s.pickupMode === "tre" ? "Tre" : "Self"} / {s.dropMode === "tre" ? "Tre" : "Self"}
                  </td>
                  <td className="px-3 py-2">
                    {s.recordOnly ? (
                      <div className="text-xs text-muted-foreground">No billing</div>
                    ) : (
                      <>
                        <div className="text-xs">{PAYMENT_STATE_LABELS[s.paymentState]}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {rupees(s.paidPaise)} of {rupees(s.totalPaise)}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      <Badge className="bg-secondary text-secondary-foreground">
                        {s.recordOnly
                          ? "Past stay (record)"
                          : s.status === "booked" && bookingPhase({ checkIn: new Date(s.checkIn), checkOut: new Date(s.checkOut) }, new Date()) !== "upcoming"
                            ? BOOKING_PHASE_LABELS[bookingPhase({ checkIn: new Date(s.checkIn), checkOut: new Date(s.checkOut) }, new Date())].card
                            : STAY_STATUS_LABELS[s.status]}
                      </Badge>
                      {s.tentative && s.status === "booked" && <Badge className={TENTATIVE_BADGE}>Tentative</Badge>}
                      {s.unsent && !s.recordOnly && s.status !== "checked_out" && <Badge className="bg-sky-100 text-sky-800">Client not updated</Badge>}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
      )}

      {openId && <StayDetailDialog stayId={openId} canManage={canManage} isAdmin={isAdmin} onClose={() => setOpenId(null)} onChanged={onChanged} />}
    </div>
  );
}

/** When each person really came or went, under the booked time. */
function Actual({ stay, field }: { stay: StayDTO; field: "arrivedAt" | "leftAt" }) {
  if (stay.recordOnly) return null;
  return (
    <>
      {stay.people
        .filter((p) => p[field])
        .map((p) => (
          <div key={p.who} className="text-[11px] text-blue-800">
            Actual {fmtDateTime(p[field])}
            {stay.people.length > 1 ? ` · ${p.name.split(" ")[0]}` : ""}
          </div>
        ))}
    </>
  );
}
