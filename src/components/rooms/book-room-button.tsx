"use client";

import { useState } from "react";
import { BedDouble, Loader2 } from "lucide-react";
import { Button, Dialog } from "@/components/ui";
import { api } from "@/lib/client";
import { stageLabel } from "@/lib/kanban";
import { BOOKABLE_STAGES } from "@/lib/stay-billing";
import type { EnquiryDTO } from "@/lib/types";
import { StayFormDialog, type GuestPick } from "./stay-form-dialog";
import type { RoomDTO } from "./shared";

/** What a lead already knows about the booking. */
export function guestPickFromLead(e: EnquiryDTO): GuestPick {
  return {
    enquiryId: e.id,
    stageLabel: stageLabel(e.stage),
    guestId: e.guest.id,
    guestName: e.guest.fullName,
    phone: e.guest.phone,
    email: e.guest.email,
    gender: e.guest.gender,
    occupancy: e.occupancy,
    companionName: e.companionName,
    stayDays: e.stayDays,
    pricePerDayINR: e.pricePerDayINR,
    roomCategory: e.roomCategory,
    preferredCheckIn: e.preferredCheckIn,
  };
}

/**
 * "Book room" on a lead, beside the Activity tab. It opens the same booking form
 * as the Rooms page with this lead's guest already chosen. Rooms are fetched on
 * click, since most leads are opened for something else.
 */
export function LeadBookRoomButton({ enquiry, onBooked }: { enquiry: EnquiryDTO; onBooked: () => void }) {
  const [rooms, setRooms] = useState<RoomDTO[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ title: string; text: string } | null>(null);

  // The same rule the server applies: the button is only live in these stages.
  const bookable = BOOKABLE_STAGES.includes(enquiry.stage);
  const stageList = BOOKABLE_STAGES.map(stageLabel).join(", ");

  async function start() {
    if (!bookable) return;
    setLoading(true);
    try {
      setRooms(await api.get<RoomDTO[]>("/api/rooms"));
    } catch (e) {
      setMessage({ title: "Could not open booking", text: e instanceof Error ? e.message : "Could not load rooms" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <span className="shrink-0" title={bookable ? undefined : `Book room is available when the lead is at: ${stageList}`}>
        <Button variant="outline" size="sm" onClick={start} disabled={loading || !bookable}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BedDouble className="h-3.5 w-3.5" />}
          Book room
        </Button>
      </span>
      {message && (
        <Dialog open onClose={() => setMessage(null)} title={message.title}>
          <div className="space-y-4 p-4 md:p-6">
            <p className="text-sm">{message.text}</p>
            <div className="flex justify-end">
              <Button onClick={() => setMessage(null)}>OK</Button>
            </div>
          </div>
        </Dialog>
      )}
      {rooms && (
        <StayFormDialog
          rooms={rooms}
          initialGuest={guestPickFromLead(enquiry)}
          onClose={() => setRooms(null)}
          onSaved={() => {
            setRooms(null);
            setMessage({ title: "Room booked", text: "The booking is on the Rooms page, where you can send the confirmation." });
            onBooked();
          }}
        />
      )}
    </>
  );
}
