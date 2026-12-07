"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { api } from "@/lib/client";
import { RoomBoard } from "./room-board";
import { StaysTable } from "./stays-table";
import { BillingSettingsForm } from "./billing-settings";
import { StayFormDialog } from "./stay-form-dialog";
import { StayDetailDialog } from "./stay-detail-dialog";
import type { RoomDTO } from "./shared";

type Tab = "board" | "stays" | "billing";

export function RoomsWorkspace({ canManage, canSettings }: { canManage: boolean; canSettings: boolean }) {
  const [tab, setTab] = useState<Tab>("board");
  const [rooms, setRooms] = useState<RoomDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ roomCode?: string; record?: boolean } | null>(null);
  // /rooms?stay=<id> — a link from a guest's Stays list opens that stay.
  const [linkedStay, setLinkedStay] = useState<string | null>(null);
  // Bumped after any change, so the stays table reloads alongside the board.
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      setRooms(await api.get<RoomDTO[]>("/api/rooms"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load rooms");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, version]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("stay");
    if (id) setLinkedStay(id);
  }, []);

  const changed = () => setVersion((v) => v + 1);

  // Other staff book, check in and move rooms too: reload every 30 seconds while
  // the page is in view, and when it is brought back. A booking form that is
  // open is left alone.
  useEffect(() => {
    if (booking) return;
    const refresh = () => {
      if (document.visibilityState === "visible") setVersion((v) => v + 1);
    };
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [booking]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "board", label: "Room board" },
    { id: "stays", label: "Stays & movement" },
    ...(canSettings ? [{ id: "billing" as Tab, label: "Billing settings" }] : []),
  ];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-1 border-b border-border">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id ? "border-brand-600 text-brand-700" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

      {tab === "board" &&
        (rooms === null ? (
          <div className="flex justify-center py-16 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : (
          <RoomBoard rooms={rooms} canManage={canManage} isAdmin={canSettings} onBook={(roomCode) => setBooking({ roomCode })} onChanged={changed} />
        ))}

      {tab === "stays" && (
        <StaysTable
          canManage={canManage}
          isAdmin={canSettings}
          version={version}
          onChanged={changed}
          onNewBooking={() => setBooking({})}
          onRecordPast={() => setBooking({ record: true })}
        />
      )}

      {tab === "billing" && canSettings && <BillingSettingsForm />}

      {linkedStay && (
        <StayDetailDialog
          stayId={linkedStay}
          canManage={canManage}
          isAdmin={canSettings}
          onClose={() => {
            setLinkedStay(null);
            window.history.replaceState(null, "", "/rooms");
          }}
          onChanged={changed}
        />
      )}

      {booking && rooms && (
        <StayFormDialog
          rooms={rooms}
          initialRoom={booking.roomCode}
          recordMode={booking.record}
          onClose={() => setBooking(null)}
          onSaved={() => {
            setBooking(null);
            changed();
          }}
        />
      )}
    </div>
  );
}
