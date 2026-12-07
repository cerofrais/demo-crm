"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge, Button, Dialog, Input, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client";
import { BOOKING_PHASE_LABELS, bookingPhase } from "@/lib/stay-billing";
import { StayDetailDialog } from "./stay-detail-dialog";
import { type RoomDTO, ROOM_STATUS_LABELS, TENTATIVE_BADGE, fmtDateTime } from "./shared";

/** Where the room's booked-but-not-in stay stands — upcoming, due, or long past. */
function nextPhase(r: RoomDTO) {
  return r.next ? bookingPhase({ checkIn: new Date(r.next.checkIn), checkOut: new Date(r.next.checkOut) }, new Date()) : null;
}

/** What the card shows: a guest in it, one due, or the room's own state. */
function cardState(r: RoomDTO): "occupied" | "reserved" | "tentative" | RoomDTO["status"] {
  if (r.status !== "ready") return r.status;
  if (r.current) return "occupied";
  if (r.next) return r.next.tentative ? "tentative" : "reserved";
  return "ready";
}

const STATE_STYLE: Record<string, string> = {
  ready: "border-emerald-300 bg-emerald-50",
  occupied: "border-blue-400 bg-blue-100",
  reserved: "border-amber-400 bg-amber-100",
  tentative: "border-2 border-dashed border-pink-400 bg-pink-50",
  blocked: "border-violet-400 bg-violet-200",
  maintenance: "border-red-400 bg-red-100",
  notready: "border-stone-400 bg-stone-200",
};

const STATE_LABEL: Record<string, string> = {
  ...ROOM_STATUS_LABELS,
  occupied: "Occupied",
  reserved: BOOKING_PHASE_LABELS.upcoming.card,
  tentative: "Tentative booking",
};

/** The card's own wording — a booking whose dates have passed is not "upcoming". */
function stateLabel(r: RoomDTO, state: string): string {
  if (state !== "reserved") return STATE_LABEL[state];
  const phase = nextPhase(r);
  return phase ? BOOKING_PHASE_LABELS[phase].card : STATE_LABEL.reserved;
}

export function RoomBoard({
  rooms,
  canManage,
  isAdmin = false,
  onBook,
  onChanged,
}: {
  rooms: RoomDTO[];
  canManage: boolean;
  isAdmin?: boolean;
  onBook: (roomCode: string) => void;
  onChanged: () => void;
}) {
  const [openRoom, setOpenRoom] = useState<RoomDTO | null>(null);
  const [openStayId, setOpenStayId] = useState<string | null>(null);
  const wings = [...new Set(rooms.map((r) => r.wing))];

  // "Upcoming" and "arrival due / past booking" are counted apart, so the chips
  // never call a stale booking upcoming.
  const chipKey = (r: RoomDTO) => {
    const s = cardState(r);
    return s === "reserved" ? `reserved:${nextPhase(r)}` : s;
  };
  const counts = rooms.reduce<Record<string, number>>((acc, r) => {
    const s = chipKey(r);
    acc[s] = (acc[s] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 text-xs">
        {["ready", "occupied", "reserved:upcoming", "reserved:due", "reserved:lapsed", "tentative", "maintenance", "blocked", "notready"].map((s) =>
          counts[s] ? (
            <span key={s} className={cn("rounded-full border px-2.5 py-1", STATE_STYLE[s.startsWith("reserved") ? "reserved" : s])}>
              {s.startsWith("reserved") ? BOOKING_PHASE_LABELS[s.split(":")[1] as keyof typeof BOOKING_PHASE_LABELS].card : STATE_LABEL[s]} · {counts[s]}
            </span>
          ) : null,
        )}
      </div>

      {wings.map((wing) => (
        <section key={wing}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{wing}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {rooms
              .filter((r) => r.wing === wing)
              .map((r) => {
                const state = cardState(r);
                const stay = r.current ?? r.next;
                return (
                  <button
                    key={r.code}
                    onClick={() => setOpenRoom(r)}
                    className={cn("rounded-lg border p-3 text-left transition-shadow hover:shadow-md", STATE_STYLE[state])}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-base font-semibold text-foreground">{r.code}</span>
                      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {r.category === "premium" ? "Premium" : "Executive"}
                      </span>
                    </div>
                    {stay ? (
                      <>
                        <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-foreground/70">{stateLabel(r, state)}</div>
                        {/* Both names on a double room, so the card says who is in it. */}
                        <div className="mt-1 text-sm font-medium">
                          <div className="truncate">{stay.guestName}</div>
                          {stay.occupancy === "double" && stay.companionName && <div className="truncate">{stay.companionName}</div>}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {r.current ? `Out ${fmtDateTime(stay.checkOut)}` : `${nextPhase(r) === "upcoming" ? "In" : "Was due"} ${fmtDateTime(stay.checkIn)}`}
                        </div>
                      </>
                    ) : (
                      <div className="mt-1 text-sm text-muted-foreground">{stateLabel(r, state)}</div>
                    )}
                    {(r.note || r.hkNote) && <div className="mt-1 text-[10px] text-muted-foreground">✎ note</div>}
                  </button>
                );
              })}
          </div>
        </section>
      ))}

      {openRoom && (
        <RoomDialog
          room={openRoom}
          canManage={canManage}
          onClose={() => setOpenRoom(null)}
          onBook={() => {
            const code = openRoom.code;
            setOpenRoom(null);
            onBook(code);
          }}
          onOpenStay={(id) => {
            setOpenRoom(null);
            setOpenStayId(id);
          }}
          onChanged={() => {
            setOpenRoom(null);
            onChanged();
          }}
        />
      )}

      {openStayId && (
        <StayDetailDialog stayId={openStayId} canManage={canManage} isAdmin={isAdmin} onClose={() => setOpenStayId(null)} onChanged={onChanged} />
      )}
    </div>
  );
}

function RoomDialog({
  room,
  canManage,
  onClose,
  onBook,
  onOpenStay,
  onChanged,
}: {
  room: RoomDTO;
  canManage: boolean;
  onClose: () => void;
  onBook: () => void;
  onOpenStay: (id: string) => void;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState(room.status);
  const [note, setNote] = useState(room.note ?? "");
  const [hkNote, setHkNote] = useState(room.hkNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/api/rooms/${room.code}`, { status, note, hkNote });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Room ${room.code}`} className="md:max-w-md">
      <div className="space-y-4 p-4 md:p-6">
        <p className="text-sm text-muted-foreground">
          {room.category === "premium" ? "Deluxe / Premium" : "Executive"} · {room.wing}
        </p>
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

        {[
          room.current && { label: "In the room now", stay: room.current },
          room.next && {
            label:
              BOOKING_PHASE_LABELS[
                bookingPhase({ checkIn: new Date(room.next.checkIn), checkOut: new Date(room.next.checkOut) }, new Date())
              ].heading,
            stay: room.next,
          },
        ]
          .filter((x): x is { label: string; stay: NonNullable<RoomDTO["current"]> } => !!x)
          .map(({ label, stay }) => (
            <div key={stay.id} className="rounded-md border border-border p-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold">{stay.guestName}</div>
                  {stay.occupancy === "double" && stay.companionName && <div className="text-sm font-semibold">{stay.companionName}</div>}
                  <div className="text-xs text-muted-foreground">
                    {fmtDateTime(stay.checkIn)} → {fmtDateTime(stay.checkOut)}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => onOpenStay(stay.id)}>
                  Open
                </Button>
              </div>
              {stay.tentative && <Badge className={cn("mt-1", TENTATIVE_BADGE)}>Tentative</Badge>}
            </div>
          ))}

        {canManage ? (
          <>
            <label className="block space-y-1">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Room status</span>
              <Select value={status} onChange={(e) => setStatus(e.target.value as RoomDTO["status"])}>
                {Object.entries(ROOM_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Maintenance note</span>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Housekeeping note</span>
              <Input value={hkNote} onChange={(e) => setHkNote(e.target.value)} />
            </label>
            <div className="flex justify-between gap-2 pt-1">
              <Button variant="outline" onClick={onBook} disabled={room.status !== "ready"}>
                Book this room
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-1 text-sm">
            <div>Status: {ROOM_STATUS_LABELS[room.status]}</div>
            {room.note && <div className="text-muted-foreground">Maintenance: {room.note}</div>}
            {room.hkNote && <div className="text-muted-foreground">Housekeeping: {room.hkNote}</div>}
          </div>
        )}
      </div>
    </Dialog>
  );
}
