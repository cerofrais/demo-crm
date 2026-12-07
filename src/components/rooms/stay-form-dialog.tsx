"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button, Dialog, Input, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/client";
import { DEFAULT_CHECK_TIME, addIstDays, computeInvoice, extraLineTotal, fromIst, nightsBetween } from "@/lib/stay-billing";
import { type RoomDTO, type StayDTO, dateOf, fromPaise, rupees, timeOf, todayIst, toPaise } from "./shared";

/** A guest the booking or record can be made for. */
export interface GuestPick {
  /** Null when the guest has no lead — only a past-stay record can use them. */
  enquiryId: string | null;
  stageLabel: string | null;
  guestId: string;
  guestName: string;
  phone: string | null;
  email: string | null;
  gender: string | null;
  occupancy?: "single" | "double" | null;
  companionName?: string | null;
  stayDays?: number | null;
  pricePerDayINR?: number | null;
  roomCategory?: "premium" | "executive" | null;
  preferredCheckIn?: string | null;
}

/** The booking fields a guest's lead already answers. */
function fromGuest<T extends { occupancy: "single" | "double"; companionName: string; rate: string; guestGender: string; checkInDate: string; checkOutDate: string }>(
  p: T,
  g: GuestPick,
  record: boolean,
): T {
  const preferred = dateOf(g.preferredCheckIn ?? null);
  // A new booking cannot start in the past, so an old preferred date is left out.
  const checkInDate = preferred && (record || preferred >= todayIst()) ? preferred : p.checkInDate;
  return {
    ...p,
    occupancy: g.occupancy ?? p.occupancy,
    companionName: g.companionName ?? p.companionName,
    rate: g.pricePerDayINR ? String(g.pricePerDayINR) : p.rate,
    guestGender: g.gender ?? "",
    checkInDate,
    // Moving the arrival must move the departure with it, or it can land before.
    checkOutDate: checkInDate ? addIstDays(checkInDate, g.stayDays || 1) : p.checkOutDate,
  };
}

/** Someone from the guest directory, offered as the second guest. */
interface Person {
  guestId: string;
  guestName: string;
  phone: string | null;
}

interface ExtraRow {
  description: string;
  /** Per unit, in rupees as typed. */
  amount: string;
  quantity: string;
  /** Once typed in, the quantity stops following the number of nights. */
  quantityTouched: boolean;
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block space-y-1 ${className ?? ""}`}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** Nights between the form's dates, or 1 while a date is missing or unreadable. */
function nightsOf(inDate: string, inTime: string, outDate: string, outTime: string): number {
  try {
    return nightsBetween(fromIst(inDate, inTime || DEFAULT_CHECK_TIME), fromIst(outDate, outTime || DEFAULT_CHECK_TIME));
  } catch {
    return 1;
  }
}

/**
 * Book a room (no `stay`), change one (`stay`), or record a past stay
 * (`recordMode`, or editing a stay that is one). Booking starts from an existing
 * guest — searched here, or handed in by their lead — whose lead has reached
 * Doctor Consultation, Booking Confirmed or Converted; a past-stay record can be made for any guest, and carries
 * no prices, invoice or emails.
 */
export function StayFormDialog({
  rooms,
  stay,
  initialRoom,
  recordMode = false,
  initialGuest,
  onClose,
  onSaved,
}: {
  rooms: RoomDTO[];
  stay?: StayDTO;
  initialRoom?: string;
  /** Open as "record a past stay". */
  recordMode?: boolean;
  /** Opened from a lead: that guest is already chosen and their details filled in. */
  initialGuest?: GuestPick;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = !!stay;
  const record = stay ? stay.recordOnly : recordMode;
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<GuestPick[]>([]);
  const [picked, setPicked] = useState<GuestPick | null>(initialGuest ?? null);
  const [searched, setSearched] = useState(false);

  // The form's own dates are the first guest's; a second guest may have theirs.
  const mine = stay?.people[0];
  const theirs = stay?.people[1];
  const checkInDefault = mine ? dateOf(mine.checkIn) : record ? "" : todayIst();
  const blank = {
    roomCode: stay?.roomCode ?? initialRoom ?? "",
    occupancy: (stay?.occupancy ?? "single") as "single" | "double",
    companionName: stay?.companionName ?? "",
    companionPhone: "",
    companionGender: "",
    guestGender: "",
    checkInDate: checkInDefault,
    checkInTime: mine ? timeOf(mine.checkIn) : DEFAULT_CHECK_TIME,
    checkOutDate: mine ? dateOf(mine.checkOut) : record ? "" : addIstDays(checkInDefault, 1),
    // The 24-hour policy: out at the hour they came in. It follows the check-in
    // time until someone sets it by hand.
    checkOutTime: mine ? timeOf(mine.checkOut) : DEFAULT_CHECK_TIME,
    ownDates: !!mine && !!theirs && (mine.checkIn !== theirs.checkIn || mine.checkOut !== theirs.checkOut),
    companionInDate: dateOf(theirs?.checkIn ?? null),
    companionInTime: timeOf(theirs?.checkIn ?? null),
    companionOutDate: dateOf(theirs?.checkOut ?? null),
    companionOutTime: timeOf(theirs?.checkOut ?? null),
    reference: stay?.reference ?? "Direct",
    tentative: stay?.tentative ?? false,
    pickupMode: (stay?.pickupMode ?? "self") as "self" | "tre",
    pickupDate: dateOf(stay?.pickupAt ?? null),
    pickupTime: timeOf(stay?.pickupAt ?? null),
    pickupLocation: stay?.pickupLocation ?? "",
    dropMode: (stay?.dropMode ?? "self") as "self" | "tre",
    dropDate: dateOf(stay?.dropAt ?? null),
    dropTime: timeOf(stay?.dropAt ?? null),
    dropLocation: stay?.dropLocation ?? "",
    rate: stay ? String(stay.ratePerNightPaise / 100) : "",
    discount: stay?.discountPct ? String(stay.discountPct) : "",
    note: stay?.note ?? "",
  };
  const [f, setF] = useState(() => (initialGuest ? fromGuest(blank, initialGuest, record) : blank));
  const [outTimeTouched, setOutTimeTouched] = useState(!!stay);
  // The second guest: an existing guest chosen from the directory, or a typed name.
  const [companion, setCompanion] = useState<Person | null>(
    stay?.companionGuestId && stay.companionName ? { guestId: stay.companionGuestId, guestName: stay.companionName, phone: null } : null,
  );
  const [companionMatches, setCompanionMatches] = useState<Person[]>([]);
  const [extras, setExtras] = useState<ExtraRow[]>(
    (stay?.extras ?? []).map((e) => ({
      description: e.description,
      amount: fromPaise(e.amountPaise),
      quantity: String(e.quantity ?? 1),
      quantityTouched: true,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  // The room is held and billed from the first arrival to the last departure.
  const apart = f.occupancy === "double" && f.ownDates;
  const earlier = apart && f.companionInDate && f.companionInDate < f.checkInDate;
  const later = apart && f.companionOutDate && f.companionOutDate > f.checkOutDate;
  const nights = nightsOf(
    earlier ? f.companionInDate : f.checkInDate,
    earlier ? f.companionInTime : f.checkInTime,
    later ? f.companionOutDate : f.checkOutDate,
    later ? f.companionOutTime : f.checkOutTime,
  );

  const discountPct = Math.round((parseFloat(f.discount) || 0) * 100) / 100;
  /** The extra lines as they will be saved: blank ones are dropped. */
  const extraLines = () =>
    extras
      .filter((e) => e.description.trim())
      .map((e) => {
        const quantity = Math.max(1, Math.round(parseFloat(e.quantity) || 1));
        return { description: e.description.trim(), amountPaise: toPaise(e.amount), ...(quantity > 1 ? { quantity } : {}) };
      });
  const beforeDiscount = computeInvoice({ nights, ratePerNightPaise: toPaise(f.rate), discountPct: 0, extras: extraLines(), gstRatePct: 0, paidPaise: 0 }).taxablePaise;
  const discountOff =
    beforeDiscount - computeInvoice({ nights, ratePerNightPaise: toPaise(f.rate), discountPct, extras: extraLines(), gstRatePct: 0, paidPaise: 0 }).taxablePaise;

  /** Starts the second guest's dates from the first's, to be changed from there. */
  function setOwnDates(on: boolean) {
    setF((p) => ({
      ...p,
      ownDates: on,
      companionInDate: p.companionInDate || p.checkInDate,
      companionInTime: p.companionInTime || p.checkInTime,
      companionOutDate: p.companionOutDate || p.checkOutDate,
      companionOutTime: p.companionOutTime || p.checkOutTime,
    }));
  }

  function setCheckInTime(v: string) {
    setF((p) => ({ ...p, checkInTime: v, checkOutTime: outTimeTouched ? p.checkOutTime : v }));
  }

  // Lines whose quantity was never typed in follow the number of nights.
  useEffect(() => {
    setExtras((rows) => rows.map((r) => (r.quantityTouched || r.quantity === String(nights) ? r : { ...r, quantity: String(nights) })));
  }, [nights]);

  // Guest search, only while booking or recording.
  useEffect(() => {
    if (editing || picked || query.trim().length < 2) {
      setMatches([]);
      setSearched(false);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const q = encodeURIComponent(query.trim());
        if (record) {
          const people = await api.get<Omit<GuestPick, "enquiryId" | "stageLabel">[]>(`/api/stays/guests?q=${q}`);
          setMatches(people.map((p) => ({ ...p, enquiryId: null, stageLabel: null })));
        } else {
          setMatches(await api.get<GuestPick[]>(`/api/stays/eligible?q=${q}`));
        }
      } catch {
        setMatches([]);
      }
      setSearched(true);
    }, 250);
    return () => clearTimeout(t);
  }, [query, picked, editing, record]);

  // Second-guest suggestions from the whole directory, so an existing guest is
  // linked rather than typed in again.
  const typedName = f.companionName.trim();
  useEffect(() => {
    if (companion || f.occupancy !== "double" || typedName.length < 2) {
      setCompanionMatches([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const rows = await api.get<Person[]>(`/api/stays/guests?q=${encodeURIComponent(typedName)}`);
        setCompanionMatches(rows.filter((p) => p.guestId !== picked?.guestId && p.guestId !== stay?.guestId));
      } catch {
        setCompanionMatches([]);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [typedName, companion, f.occupancy, picked?.guestId, stay?.guestId]);

  function pick(g: GuestPick) {
    setPicked(g);
    setF((p) => fromGuest(p, g, record));
  }

  // The category the guest asked for is listed first; the room is still chosen by hand.
  const wanted = picked?.roomCategory;
  const readyRooms = useMemo(() => {
    const open = record ? rooms : rooms.filter((r) => r.status === "ready" || r.code === stay?.roomCode);
    return wanted ? [...open].sort((a, b) => Number(b.category === wanted) - Number(a.category === wanted)) : open;
  }, [rooms, stay, record, wanted]);

  async function submit() {
    setError(null);
    if (!editing && !picked) return setError("Choose the guest first");
    if (!f.roomCode) return setError("Choose a room");
    if (!f.checkInDate || !f.checkOutDate) return setError("Enter the check-in and check-out dates");
    if (f.occupancy === "double" && f.ownDates && (!f.companionInDate || !f.companionOutDate)) return setError("Enter the second guest's dates");
    if (!record) {
      // Zero is a real answer here: a complimentary stay. Only an empty box is not.
      const rate = f.rate.trim();
      if (!rate || !Number.isFinite(parseFloat(rate)) || parseFloat(rate) < 0) {
        return setError("Enter the nightly rate — 0 for a complimentary stay");
      }
      if (f.occupancy === "double" && !companion && !typedName) return setError("Name the second guest");
      if (f.pickupMode === "tre" && !f.pickupDate) return setError("Set the pickup date");
      if (f.dropMode === "tre" && !f.dropDate) return setError("Set the drop date");
      if (discountPct < 0 || discountPct > 100) return setError("The discount is a percentage, from 0 to 100");
    }
    const double = f.occupancy === "double";
    const body = {
      roomCode: f.roomCode,
      occupancy: f.occupancy,
      companionName: double ? companion?.guestName ?? (typedName || null) : null,
      companionGuestId: double ? companion?.guestId ?? null : null,
      companionPhone: double && !companion ? f.companionPhone.trim() || null : null,
      // Left out when blank so editing does not wipe a gender the form cannot show.
      companionGender: double ? f.companionGender || undefined : null,
      checkInDate: f.checkInDate,
      checkInTime: f.checkInTime || DEFAULT_CHECK_TIME,
      checkOutDate: f.checkOutDate,
      checkOutTime: f.checkOutTime || DEFAULT_CHECK_TIME,
      companionCheckInDate: apart ? f.companionInDate : null,
      companionCheckInTime: apart ? f.companionInTime || DEFAULT_CHECK_TIME : null,
      companionCheckOutDate: apart ? f.companionOutDate : null,
      companionCheckOutTime: apart ? f.companionOutTime || DEFAULT_CHECK_TIME : null,
      reference: f.reference.trim() || null,
      note: f.note,
      ...(record
        ? { ratePerNightPaise: 0 }
        : {
            tentative: f.tentative,
            pickupMode: f.pickupMode,
            pickupDate: f.pickupMode === "tre" ? f.pickupDate : null,
            pickupTime: f.pickupMode === "tre" ? f.pickupTime || "00:00" : null,
            pickupLocation: f.pickupMode === "tre" ? f.pickupLocation : null,
            dropMode: f.dropMode,
            dropDate: f.dropMode === "tre" ? f.dropDate : null,
            dropTime: f.dropMode === "tre" ? f.dropTime || "00:00" : null,
            dropLocation: f.dropMode === "tre" ? f.dropLocation : null,
            ratePerNightPaise: toPaise(f.rate),
            discountPct,
            extras: extraLines(),
          }),
    };
    setSaving(true);
    try {
      if (editing) await api.patch(`/api/stays/${stay!.id}`, body);
      else if (record) await api.post("/api/stays", { ...body, recordOnly: true, guestId: picked!.guestId, enquiryId: picked!.enquiryId, guestGender: f.guestGender || null });
      else await api.post("/api/stays", { ...body, guestId: picked!.guestId, enquiryId: picked!.enquiryId, guestGender: f.guestGender || null });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const title = editing ? `${record ? "Change record" : "Change booking"} · ${stay!.guestName}` : record ? "Record a past stay" : "New room booking";

  return (
    <Dialog open onClose={onClose} title={title} className="md:max-w-2xl">
      <div className="space-y-4 p-4 md:p-6">
        {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

        {record && (
          <p className="rounded-md bg-secondary px-3 py-2 text-xs text-muted-foreground">
            A past stay is kept as a record of who stayed where. It has no invoice, takes no payments and sends no emails, and it does not
            change the guest&apos;s lead.
          </p>
        )}

        {!editing && (
          <div className="space-y-2">
            <Field label="Guest">
              {picked ? (
                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                  <span>
                    <strong>{picked.guestName}</strong>{" "}
                    <span className="text-muted-foreground">
                      · {picked.phone ?? "no phone"}
                      {picked.stageLabel ? ` · ${picked.stageLabel}` : ""}
                    </span>
                  </span>
                  {!initialGuest && (
                    <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setPicked(null)}>
                      change
                    </button>
                  )}
                </div>
              ) : (
                <Input autoFocus placeholder="Search by name, phone or email" value={query} onChange={(e) => setQuery(e.target.value)} />
              )}
            </Field>
            {!picked && matches.length > 0 && (
              <div className="max-h-48 overflow-auto rounded-md border border-border">
                {matches.map((g) => (
                  <button key={`${g.guestId}-${g.enquiryId ?? ""}`} onClick={() => pick(g)} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-secondary">
                    <span className="font-medium">{g.guestName}</span>
                    <span className="text-xs text-muted-foreground">
                      {g.phone ?? "no phone"}
                      {g.stageLabel ? ` · ${g.stageLabel}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {!picked && searched && matches.length === 0 && (
              <p className="text-xs text-muted-foreground">
                {record
                  ? "No guest matches. Add them from the Guests page first, then come back."
                  : "No guest with a lead at Doctor Consultation, Booking Confirmed or Converted matches. Move their lead there first, then come back."}
              </p>
            )}
            {!record && picked && !picked.email && (
              <p className="text-xs text-amber-700">This guest has no email address — you can book, but the confirmation can&apos;t be emailed until one is added.</p>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={wanted ? `Room · asked for ${wanted === "premium" ? "Deluxe / Premium" : "Executive"}` : "Room"}>
            <Select value={f.roomCode} onChange={(e) => set("roomCode", e.target.value)}>
              <option value="">Select a room</option>
              {readyRooms.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.code} · {r.category === "premium" ? "Deluxe / Premium" : "Executive"}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Occupancy">
            <Select value={f.occupancy} onChange={(e) => set("occupancy", e.target.value as "single" | "double")}>
              <option value="single">Single</option>
              <option value="double">Double</option>
            </Select>
          </Field>
          {f.occupancy === "double" && (
            <>
              <div className="space-y-1 sm:col-span-2">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Second guest{record ? " (if known)" : ""}
                </span>
                {companion ? (
                  <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                    <span>
                      <strong>{companion.guestName}</strong>
                      <span className="text-muted-foreground"> · existing guest{companion.phone ? ` · ${companion.phone}` : ""}</span>
                    </span>
                    <button
                      className="text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setCompanion(null);
                        set("companionName", "");
                      }}
                    >
                      change
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        className="sm:col-span-2"
                        placeholder="Search a guest, or type a new name"
                        value={f.companionName}
                        onChange={(e) => set("companionName", e.target.value)}
                      />
                      <Select value={f.companionGender} onChange={(e) => set("companionGender", e.target.value)} aria-label="Second guest gender">
                        <option value="">Gender —</option>
                        <option value="female">Female</option>
                        <option value="male">Male</option>
                      </Select>
                    </div>
                    {companionMatches.length > 0 && (
                      <div className="max-h-40 overflow-auto rounded-md border border-border">
                        {companionMatches.map((p) => (
                          <button
                            key={p.guestId}
                            onClick={() => {
                              setCompanion(p);
                              set("companionName", p.guestName);
                            }}
                            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-secondary"
                          >
                            <span className="font-medium">{p.guestName}</span>
                            <span className="text-xs text-muted-foreground">{p.phone ?? "no phone"}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {typedName.length >= 2 && (
                      <div className="grid gap-2 sm:grid-cols-3">
                        <Input
                          className="sm:col-span-2"
                          placeholder="Phone (optional) — links them if they are already a guest"
                          value={f.companionPhone}
                          onChange={(e) => set("companionPhone", e.target.value)}
                        />
                        <p className="self-center text-[11px] text-muted-foreground">Pick a match above, or a new guest record is made.</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
          {apart && <p className="text-xs font-semibold sm:col-span-2">{picked?.guestName ?? stay?.guestName ?? "First guest"}</p>}
          <Field label="Check-in date">
            <Input type="date" value={f.checkInDate} onChange={(e) => set("checkInDate", e.target.value)} />
          </Field>
          <Field label="Check-in time">
            <Input type="time" value={f.checkInTime} onChange={(e) => setCheckInTime(e.target.value)} />
          </Field>
          <Field label="Check-out date">
            <Input type="date" value={f.checkOutDate} onChange={(e) => set("checkOutDate", e.target.value)} />
          </Field>
          <Field label="Check-out time">
            <Input
              type="time"
              value={f.checkOutTime}
              onChange={(e) => {
                setOutTimeTouched(true);
                set("checkOutTime", e.target.value);
              }}
            />
          </Field>
          {f.occupancy === "double" && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={f.ownDates} onChange={(e) => setOwnDates(e.target.checked)} />
              The second guest has different dates or times
            </label>
          )}
          {apart && (
            <>
              <p className="text-xs font-semibold sm:col-span-2">{companion?.guestName ?? (typedName || "Second guest")}</p>
              <Field label="Check-in date">
                <Input type="date" value={f.companionInDate} onChange={(e) => set("companionInDate", e.target.value)} />
              </Field>
              <Field label="Check-in time">
                <Input type="time" value={f.companionInTime} onChange={(e) => set("companionInTime", e.target.value)} />
              </Field>
              <Field label="Check-out date">
                <Input type="date" value={f.companionOutDate} onChange={(e) => set("companionOutDate", e.target.value)} />
              </Field>
              <Field label="Check-out time">
                <Input type="time" value={f.companionOutTime} onChange={(e) => set("companionOutTime", e.target.value)} />
              </Field>
              <p className="text-[11px] text-muted-foreground sm:col-span-2">
                The room is held and billed from the first arrival to the last departure: {nights} {nights === 1 ? "night" : "nights"}.
              </p>
            </>
          )}
        </div>

        <Field label="Reference">
          <Input placeholder="Direct, or who sent them" value={f.reference} onChange={(e) => set("reference", e.target.value)} />
        </Field>

        {!record && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.tentative} onChange={(e) => set("tentative", e.target.checked)} />
              Dates are tentative
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              {(["pickup", "drop"] as const).map((k) => {
                const mode = k === "pickup" ? f.pickupMode : f.dropMode;
                return (
                  <div key={k} className="space-y-2 rounded-md border border-border p-3">
                    <Field label={k === "pickup" ? "Pickup" : "Drop"}>
                      <Select value={mode} onChange={(e) => set(k === "pickup" ? "pickupMode" : "dropMode", e.target.value as "self" | "tre")}>
                        <option value="self">Self</option>
                        <option value="tre">Arranged by Trē</option>
                      </Select>
                    </Field>
                    {mode === "tre" && (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <Input type="date" value={k === "pickup" ? f.pickupDate : f.dropDate} onChange={(e) => set(k === "pickup" ? "pickupDate" : "dropDate", e.target.value)} />
                          <Input type="time" value={k === "pickup" ? f.pickupTime : f.dropTime} onChange={(e) => set(k === "pickup" ? "pickupTime" : "dropTime", e.target.value)} />
                        </div>
                        <Input
                          placeholder={k === "pickup" ? "Pickup location" : "Drop location"}
                          value={k === "pickup" ? f.pickupLocation : f.dropLocation}
                          onChange={(e) => set(k === "pickup" ? "pickupLocation" : "dropLocation", e.target.value)}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Rate per night (₹, before GST)">
                <Input type="number" min={0} placeholder="0 for a complimentary stay" value={f.rate} onChange={(e) => set("rate", e.target.value)} />
              </Field>
              <Field label="Discount (%)">
                <Input type="number" min={0} max={100} step="0.01" value={f.discount} onChange={(e) => set("discount", e.target.value)} />
                {discountOff > 0 && <p className="mt-1 text-xs text-muted-foreground">{rupees(discountOff)} off, before GST</p>}
              </Field>
            </div>
            {f.rate.trim() !== "" && parseFloat(f.rate) === 0 && (
              <p className="-mt-2 text-xs text-muted-foreground">Complimentary — the room line on the invoice reads ₹0. Extra lines below are still charged.</p>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Extra invoice lines</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setExtras((x) => [...x, { description: "", amount: "", quantity: String(nights), quantityTouched: false }])}
                >
                  <Plus className="h-3.5 w-3.5" /> Add line
                </Button>
              </div>
              {extras.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  Each line is a price per unit × quantity. A new line starts at {nights} {nights === 1 ? "night" : "nights"} — for a per-night
                  charge such as an attendant. Set the quantity to 1 for a one-off charge such as a pickup.
                </p>
              )}
              {extras.map((e, i) => {
                const qty = Math.max(1, Math.round(parseFloat(e.quantity) || 1));
                const total = extraLineTotal({ description: e.description, amountPaise: toPaise(e.amount), quantity: qty });
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <Input
                      className="min-w-0 flex-1 basis-full sm:basis-auto"
                      placeholder="Description (e.g. Attendant, Airport pickup)"
                      value={e.description}
                      onChange={(ev) => setExtras((x) => x.map((r, j) => (j === i ? { ...r, description: ev.target.value } : r)))}
                    />
                    <Input
                      className="w-28"
                      type="number"
                      min={0}
                      placeholder="₹ each"
                      aria-label="Price each"
                      value={e.amount}
                      onChange={(ev) => setExtras((x) => x.map((r, j) => (j === i ? { ...r, amount: ev.target.value } : r)))}
                    />
                    <span className="text-muted-foreground">×</span>
                    <Input
                      className="w-20"
                      type="number"
                      min={1}
                      aria-label="Quantity"
                      value={e.quantity}
                      onChange={(ev) => setExtras((x) => x.map((r, j) => (j === i ? { ...r, quantity: ev.target.value, quantityTouched: true } : r)))}
                    />
                    <span className="w-24 text-right text-xs tabular-nums text-muted-foreground">{e.amount ? `= ${rupees(total)}` : ""}</span>
                    <Button size="icon" variant="ghost" onClick={() => setExtras((x) => x.filter((_, j) => j !== i))} aria-label="Remove line">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <Field label={record ? "Note" : "Reception note (internal)"}>
          <Textarea rows={2} value={f.note} onChange={(e) => set("note", e.target.value)} />
        </Field>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {editing ? "Save changes" : record ? "Save record" : "Book room"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
