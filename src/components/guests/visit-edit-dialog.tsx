"use client";

/** Correcting one Visit History row. Only what was changed is sent. */

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Dialog, Input, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/client";
import { PAYMENT_LABELS, ROOM_CATEGORY_LABELS, type VisitDTO } from "@/lib/visits";

export interface RoomOption {
  code: string;
  category: "premium" | "executive";
}

const DETAIL_LABELS = ["Reference", "Comments", "Location they are from", "Potential to retarget", "Been to other properties"];

const OCCUPANCY: Record<string, string> = { single: "Single", double: "Double", triple: "Triple", group: "Group", day_tour: "Day tour" };

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block space-y-1 ${className ?? ""}`}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const formOf = (v: VisitDTO) => ({
  guestName: v.guestName,
  phone: v.phone ?? "",
  email: v.email ?? "",
  nationality: v.nationality ?? "",
  age: v.age?.toString() ?? "",
  arrivalDate: v.arrivalDate ?? "",
  departureDate: v.departureDate ?? "",
  nights: v.nights?.toString() ?? "",
  occupancy: v.occupancy ?? "",
  roomCategory: v.roomCategory ?? "",
  roomCode: v.roomCode ?? "",
  paymentType: v.paymentType as string,
  didNotArrive: v.didNotArrive,
});

export function VisitEditDialog({
  visit,
  rooms,
  canManageRooms,
  onClose,
  onSaved,
}: {
  visit: VisitDTO;
  rooms: RoomOption[];
  canManageRooms: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [start] = useState(() => formOf(visit));
  const [f, setF] = useState(start);
  const [details, setDetails] = useState<Record<string, string>>(visit.details ?? {});
  const [clearIssues, setClearIssues] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => setF((prev) => ({ ...prev, [key]: value }));

  const booking = visit.booking;
  const finished = !!booking && booking.status === "checked_out" && !booking.recordOnly;
  const lockRoom = !!booking && (finished || !canManageRooms);
  const lockArrival = lockRoom || booking?.status === "checked_in";
  const counted =
    f.arrivalDate && f.departureDate && f.departureDate >= f.arrivalDate
      ? Math.round((Date.parse(`${f.departureDate}T00:00:00Z`) - Date.parse(`${f.arrivalDate}T00:00:00Z`)) / 86_400_000)
      : null;

  const offered = rooms.filter((r) => !f.roomCategory || r.category === f.roomCategory);

  function changes(): Record<string, unknown> {
    const patch: Record<string, unknown> = {};
    const changed = (key: keyof typeof f) => f[key] !== start[key];
    const text = (key: "phone" | "email" | "nationality" | "arrivalDate" | "departureDate" | "occupancy" | "roomCode") => {
      if (changed(key)) patch[key] = f[key].trim() || null;
    };
    if (changed("guestName")) patch.guestName = f.guestName.trim();
    text("phone");
    text("email");
    text("nationality");
    text("arrivalDate");
    text("departureDate");
    text("occupancy");
    text("roomCode");
    if (changed("age")) patch.age = f.age ? Number(f.age) : null;
    if (changed("paymentType")) patch.paymentType = f.paymentType;
    if (!booking) {
      // On a booking these follow its room and dates.
      if (changed("roomCategory")) patch.roomCategory = f.roomCategory || null;
      if (changed("nights") && counted === null) patch.nights = f.nights ? Number(f.nights) : null;
      if (changed("didNotArrive")) patch.didNotArrive = f.didNotArrive;
    }
    if (visit.details) {
      const edited = Object.fromEntries(
        Object.entries(details)
          .filter(([k, val]) => val.trim() !== (visit.details?.[k] ?? ""))
          .map(([k, val]) => [k, val.trim()]),
      );
      if (Object.keys(edited).length) patch.details = edited;
    }
    if (clearIssues) patch.clearIssues = true;
    return patch;
  }

  async function save() {
    const patch = changes();
    if (!Object.keys(patch).length) return onClose();
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/visits/${visit.id}`, patch);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Edit visit · ${visit.guestName}`} className="md:max-w-2xl">
      <div className="space-y-4 p-4">
        {booking && (
          <p className="rounded-md bg-secondary px-3 py-2 text-xs text-muted-foreground">
            This row comes from a room booking. Changing the room or dates here changes the booking too
            {finished ? " — but this stay has finished, so they can no longer be changed" : ""}
            {!finished && !canManageRooms ? " — which needs the 'Manage rooms and stays' permission" : ""}. Occupancy, cancelling and the second guest are changed
            in Rooms. Name, phone and email here change this list only.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Arrival">
            <Input type="date" value={f.arrivalDate} disabled={lockArrival} onChange={(e) => set("arrivalDate", e.target.value)} />
          </Field>
          <Field label="Departure">
            <Input type="date" value={f.departureDate} min={f.arrivalDate || undefined} disabled={lockRoom} onChange={(e) => set("departureDate", e.target.value)} />
          </Field>
          <Field label="Nights">
            <Input
              type="number"
              min={0}
              value={counted !== null && (f.arrivalDate !== start.arrivalDate || f.departureDate !== start.departureDate) ? String(counted) : f.nights}
              disabled={!!booking || counted !== null}
              onChange={(e) => set("nights", e.target.value)}
            />
          </Field>
          <Field label="Room category">
            <Select
              value={f.roomCategory}
              disabled={lockRoom}
              onChange={(e) => {
                const category = e.target.value;
                setF((prev) => ({
                  ...prev,
                  roomCategory: category,
                  roomCode: !category || rooms.some((r) => r.code === prev.roomCode && r.category === category) ? prev.roomCode : "",
                }));
              }}
            >
              <option value="">Not known</option>
              {Object.entries(ROOM_CATEGORY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Room">
            <Select
              value={f.roomCode}
              disabled={lockRoom}
              onChange={(e) => {
                const code = e.target.value;
                setF((prev) => ({ ...prev, roomCode: code, roomCategory: rooms.find((r) => r.code === code)?.category ?? prev.roomCategory }));
              }}
            >
              <option value="">Not known</option>
              {offered.map((r) => (
                <option key={r.code} value={r.code}>{r.code}</option>
              ))}
            </Select>
          </Field>
          <Field label="Occupancy">
            <Select value={f.occupancy} disabled={!!booking} onChange={(e) => set("occupancy", e.target.value)}>
              <option value="">Not stated</option>
              {Object.entries(OCCUPANCY).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Guest name" className="sm:col-span-2">
            <Input value={f.guestName} onChange={(e) => set("guestName", e.target.value)} />
          </Field>
          <Field label="Age">
            <Input type="number" min={1} max={110} value={f.age} onChange={(e) => set("age", e.target.value)} />
            {visit.ageFromForm && (
              <p className="mt-1 text-xs text-muted-foreground">The list shows {visit.shownAge}, as stated on the pre-arrival form. An age typed here replaces it.</p>
            )}
            {visit.ageFromBirth && (
              <p className="mt-1 text-xs text-muted-foreground">The list shows {visit.shownAge}, from the date of birth. An age typed here replaces it.</p>
            )}
          </Field>
          <Field label="Phone">
            <Input value={f.phone} inputMode="tel" onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <Field label="Email">
            <Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </Field>
          <Field label="Nationality">
            <Input value={f.nationality} onChange={(e) => set("nationality", e.target.value)} />
          </Field>
          <Field label="Payment">
            <Select value={f.paymentType} onChange={(e) => set("paymentType", e.target.value)}>
              {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          {!booking && (
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={f.didNotArrive} onChange={(e) => set("didNotArrive", e.target.checked)} /> Did not arrive
            </label>
          )}
        </div>

        {visit.details && (
          <div className="grid gap-3 sm:grid-cols-2">
            {[...new Set([...DETAIL_LABELS, ...Object.keys(visit.details)])].map((label) => (
              <Field key={label} label={label} className={label === "Comments" ? "sm:col-span-2" : undefined}>
                {label === "Comments" ? (
                  <Textarea value={details[label] ?? ""} onChange={(e) => setDetails((d) => ({ ...d, [label]: e.target.value }))} />
                ) : (
                  <Input value={details[label] ?? ""} onChange={(e) => setDetails((d) => ({ ...d, [label]: e.target.value }))} />
                )}
              </Field>
            ))}
          </div>
        )}

        {visit.issues.length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <p>{visit.issues.join("; ")}</p>
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={clearIssues} onChange={(e) => setClearIssues(e.target.checked)} /> Checked — remove this note
            </label>
          </div>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy || !f.guestName.trim()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
