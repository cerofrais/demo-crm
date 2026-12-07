"use client";

/** The Visit History screen: every visit from the retreat's guest list. */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, Loader2, Pencil } from "lucide-react";
import { Button, HorizontalScrollbar, Input, Select } from "@/components/ui";
import { api } from "@/lib/client";
import { GENDER_LABELS, PAYMENT_LABELS, ROOM_CATEGORY_LABELS, type VisitDTO } from "@/lib/visits";
import { fmtVisitDay, visitStay } from "./guest-history";
import { VisitEditDialog, type RoomOption } from "./visit-edit-dialog";

interface ListDTO {
  items: VisitDTO[];
  total: number;
  nights: number;
  page: number;
  pageSize: number;
  canDownload: boolean;
  canEdit: boolean;
  canManageRooms: boolean;
  rooms: RoomOption[];
}

const BOOKING_LABELS = { booked: "Booked", checked_in: "Checked in", checked_out: "Checked out", cancelled: "Cancelled" } as const;

/** How often the open page re-reads, so a room booked elsewhere appears. */
const REFRESH_MS = 30_000;

export function VisitHistory({ canOpenGuests }: { canOpenGuests: boolean }) {
  const [q, setQ] = useState("");
  const [month, setMonth] = useState("");
  const [payment, setPayment] = useState("");
  const [link, setLink] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<VisitDTO | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  // Bumped to read the same page again.
  const [version, setVersion] = useState(0);

  const filters = useMemo(() => {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (month) p.set("month", month);
    if (payment) p.set("payment", payment);
    if (link) p.set("link", link);
    if (flagged) p.set("flagged", "1");
    return p.toString();
  }, [q, month, payment, link, flagged]);

  useEffect(() => setPage(1), [filters]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const wait = setTimeout(() => {
      api
        .get<ListDTO>(`/api/visits?${filters}&page=${page}`)
        .then((d) => {
          if (!live) return;
          setData(d);
          setError(null);
        })
        .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load visits"))
        .finally(() => live && setLoading(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [filters, page]);

  useEffect(() => {
    if (!version) return;
    let live = true;
    api
      .get<ListDTO>(`/api/visits?${filters}&page=${page}`)
      .then((d) => live && setData(d))
      // The list on screen stays; the next read may succeed.
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // Filter and page changes are the effect above's to handle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  useEffect(() => {
    const again = () => document.visibilityState === "visible" && setVersion((v) => v + 1);
    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, []);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, email or UHID…" className="w-full sm:w-72" aria-label="Search visits" />
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-40" aria-label="Arrival month" />
        <Select value={payment} onChange={(e) => setPayment(e.target.value)} className="w-40" aria-label="Paid or complimentary">
          <option value="">All payment types</option>
          {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </Select>
        <Select value={link} onChange={(e) => setLink(e.target.value)} className="w-44" aria-label="Linked to a CRM guest">
          <option value="">Linked or not</option>
          <option value="linked">Linked to a CRM guest</option>
          <option value="unlinked">Not linked</option>
        </Select>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> Needs checking
        </label>
        {data?.canDownload && (
          <a href={`/api/visits?${filters}&format=csv`} className="ml-auto">
            <Button variant="outline" size="sm"><Download className="h-3.5 w-3.5" /> CSV</Button>
          </a>
        )}
      </div>

      <p role="status" className="text-sm text-muted-foreground">
        {loading && <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />}
        {data ? `${data.total} visits · ${data.nights} nights` : ""}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <div>
        {/* relative: keeps the hidden "Edit" heading inside the box, or it widens the whole page. */}
        <div ref={tableRef} tabIndex={0} role="region" aria-label="Visits table" className="scrollbar-none relative overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[70rem] text-sm">
            <thead className="bg-secondary text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {["Arrival", "Departure", "Guest", "Gender", "Age", "Phone", "Stay", "Room category", "Room", "Payment", "Additional details / checks"].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium">{h}</th>
                ))}
                {data?.canEdit && <th className="px-3 py-2"><span className="sr-only">Edit</span></th>}
              </tr>
            </thead>
            <tbody>
              {data?.items.map((v) => (
                <tr key={v.id} className="border-t border-border align-top">
                  <td className="whitespace-nowrap px-3 py-2">{fmtVisitDay(v.arrivalDate)}</td>
                  <td className="whitespace-nowrap px-3 py-2">{fmtVisitDay(v.departureDate)}</td>
                  <td className="px-3 py-2">
                    {v.guestId && canOpenGuests ? (
                      <Link href={`/guests?q=${encodeURIComponent(v.phone ?? v.guestName)}`} className="font-medium text-brand-700 hover:underline">{v.guestName}</Link>
                    ) : (
                      <span className="font-medium">{v.guestName}</span>
                    )}
                    {!v.guestId && <span className="ml-1 text-xs text-muted-foreground">(not linked)</span>}
                    {v.booking && (
                      <div className="text-xs text-muted-foreground">
                        {v.booking.recordOnly ? "Past-stay record" : `Room booking · ${BOOKING_LABELS[v.booking.status]}`}
                      </div>
                    )}
                    {v.editedByName && <div className="text-xs text-muted-foreground">Corrected by {v.editedByName}</div>}
                  </td>
                  <td className="px-3 py-2">{v.gender ? GENDER_LABELS[v.gender] : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2" title={v.ageFromBirth ? "Age at arrival, from the date of birth" : v.ageFromForm ? "Age as stated on the pre-arrival form" : undefined}>
                    {v.shownAge ?? "—"}
                    {/* A wide gap means one of the two is wrong, so both are shown. */}
                    {v.ageFromBirth && v.age !== null && v.shownAge !== null && Math.abs(v.age - v.shownAge) > 2 && (
                      <div className="text-xs text-amber-700">list says {v.age}</div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{v.phone ?? "—"}</td>
                  <td className="px-3 py-2">{[visitStay(v), v.occupancy?.replace("_", " ")].filter(Boolean).join(" · ")}</td>
                  <td className="px-3 py-2">{v.roomCategory ? ROOM_CATEGORY_LABELS[v.roomCategory] : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{v.roomCode ?? "—"}</td>
                  <td className="px-3 py-2">{PAYMENT_LABELS[v.paymentType]}</td>
                  <td className="max-w-md px-3 py-2 text-xs text-muted-foreground">
                    {v.details && Object.entries(v.details).map(([k, val]) => (
                      <div key={k}><span className="font-medium">{k}:</span> {val}</div>
                    ))}
                    {v.issues.length > 0 && <div className="text-amber-700">{v.issues.join("; ")}{v.sheetRows && ` (${v.sheetRows})`}</div>}
                  </td>
                  {data.canEdit && (
                    <td className="px-3 py-2 text-right">
                      <Button variant="outline" size="sm" onClick={() => setEditing(v)} aria-label={`Edit the visit of ${v.guestName}`}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
              {data && data.items.length === 0 && (
                <tr><td colSpan={data.canEdit ? 12 : 11} className="px-3 py-8 text-center text-muted-foreground">No visits match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {/* A long list puts the table's own scrollbar below the last row, so this one stays on screen. */}
        <HorizontalScrollbar targetRef={tableRef} className="sticky bottom-2 z-10 mt-2 border border-border shadow-md" thumbClassName="bg-brand-500" />
      </div>

      {editing && data && (
        <VisitEditDialog
          key={editing.id}
          visit={editing}
          rooms={data.rooms}
          canManageRooms={data.canManageRooms}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setVersion((v) => v + 1);
          }}
        />
      )}

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}
