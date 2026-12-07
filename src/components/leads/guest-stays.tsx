"use client";

import { useEffect, useState } from "react";
import { BedDouble } from "lucide-react";
import { api } from "@/lib/client";
import { BOOKING_PHASE_LABELS, bookingPhase } from "@/lib/stay-billing";
import type { GuestStayDTO } from "@/lib/stays";

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

function statusText(s: GuestStayDTO): string {
  if (s.recordOnly) return "Past stay (record)";
  if (s.status === "booked") return BOOKING_PHASE_LABELS[bookingPhase({ checkIn: new Date(s.checkIn), checkOut: new Date(s.checkOut) }, new Date())].card;
  return { checked_in: "In the room", checked_out: "Checked out", cancelled: "Cancelled", booked: "Booked" }[s.status];
}

/**
 * The rooms this guest has stayed in or has booked, on their lead — so "which
 * room was she in?" is answered where the question comes up. Includes stays
 * where they were the second guest in someone else's room. Renders nothing for
 * a guest who has no stays (and for anyone without the Rooms feature).
 */
export function GuestStays({ guestId }: { guestId: string }) {
  const [stays, setStays] = useState<GuestStayDTO[] | null>(null);

  useEffect(() => {
    let live = true;
    setStays(null);
    api
      .get<GuestStayDTO[]>(`/api/guests/${guestId}/stays`)
      .then((rows) => live && setStays(rows))
      .catch(() => live && setStays([]));
    return () => {
      live = false;
    };
  }, [guestId]);

  if (!stays || stays.length === 0) return null;

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <BedDouble className="h-3.5 w-3.5" /> Stays
      </p>
      <ul className="space-y-2">
        {stays.map((s) => (
          <li key={s.id} className="flex items-start justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium">
                Room {s.roomCode}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">{s.roomCategory === "premium" ? "Deluxe / Premium" : "Executive"}</span>
              </div>
              <div className="text-xs text-muted-foreground">
                {fmtDate(s.checkIn)} → {fmtDate(s.checkOut)} · {s.nights} night{s.nights === 1 ? "" : "s"}
              </div>
              {s.withName && (
                <div className="text-xs text-muted-foreground">
                  {s.role === "guest" ? "With " : "As second guest of "}
                  {s.withName}
                </div>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
              <span className="rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">{statusText(s)}</span>
              <a href={`/rooms?stay=${s.id}`} className="text-brand-700 hover:underline">
                Open
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
