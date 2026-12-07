"use client";

/**
 * A guest's UHID and the visits the retreat's guest list records for them.
 */

import { useCallback, useEffect, useState } from "react";
import { History, Loader2 } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { api } from "@/lib/client";
import { PAYMENT_LABELS, type VisitDTO } from "@/lib/visits";

interface GuestHistoryDTO {
  uhid: string | null;
  canIssueUhid: boolean;
  canEditUhid: boolean;
  visits: VisitDTO[];
}

export const fmtVisitDay = (day: string | null) =>
  day ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "—";

const todayInIndia = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

export function visitStay(v: VisitDTO): string {
  if (v.didNotArrive) return "Did not arrive";
  if (v.dayVisit) return "Day visit";
  return v.nights == null ? "" : `${v.nights} night${v.nights === 1 ? "" : "s"}`;
}

/**
 * "Issue UHID" for an arrival the Rooms screen did not record. Two steps on
 * purpose: the number is permanent.
 */
export function IssueUhid({ guestId, onIssued }: { guestId: string; onIssued: (uhid: string) => void }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(todayInIndia);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      // Its own text colour: it also sits on the dark clinical-forms header.
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="text-foreground">
        Issue UHID
      </Button>
    );
  }

  async function issue() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ uhid: string }>(`/api/guests/${guestId}/uhid`, { arrivalDate: day });
      onIssued(res.uhid);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not issue the UHID");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-3 text-sm text-foreground">
      <label className="block">
        <span className="text-xs font-medium text-muted-foreground">Date the guest arrived</span>
        <Input type="date" value={day} max={todayInIndia()} onChange={(e) => setDay(e.target.value)} className="mt-1" />
      </label>
      <p className="text-xs text-muted-foreground">The UHID takes its month from this date. Only an administrator can correct it afterwards.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" onClick={issue} disabled={busy || !day}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Issue UHID
        </Button>
      </div>
    </div>
  );
}

/** Correct a UHID already given. Shown only to those who may. */
export function EditUhid({ guestId, uhid, onChanged }: { guestId: string; uhid: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(uhid);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the number is ahead of the series and has to be asked for twice.
  const [ahead, setAhead] = useState(false);

  if (!open) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="text-foreground"
        onClick={() => {
          setValue(uhid);
          setError(null);
          setAhead(false);
          setOpen(true);
        }}
      >
        Edit UHID
      </Button>
    );
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/guests/${guestId}/uhid`, { uhid: value, ...(ahead ? { confirmAhead: true } : {}) });
      setOpen(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not change the UHID");
      setAhead((e as { code?: string }).code === "CONFIRM_REQUIRED");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-3 text-left text-sm text-foreground">
      <label className="block">
        <span className="text-xs font-medium text-muted-foreground">Correct UHID</span>
        <Input
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
            setAhead(false);
          }}
          autoCapitalize="characters"
          spellCheck={false}
          className="mt-1 font-mono"
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Forms printed earlier keep the old number. The change is recorded in the Activity Log.
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} disabled={busy || !value.trim() || value.trim().toUpperCase() === uhid}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {ahead ? "Use this number anyway" : "Save"}
        </Button>
      </div>
    </div>
  );
}

/** The block on a lead's Details tab. Renders nothing when there is nothing to say. */
export function GuestHistory({ guestId }: { guestId: string }) {
  const [data, setData] = useState<GuestHistoryDTO | null>(null);

  const load = useCallback(() => {
    let live = true;
    api
      .get<GuestHistoryDTO>(`/api/guests/${guestId}/visits`)
      .then((d) => live && setData(d))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [guestId]);

  useEffect(() => {
    setData(null);
    return load();
  }, [load]);

  if (!data || (!data.uhid && !data.canIssueUhid && data.visits.length === 0)) return null;

  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3">
      {(data.uhid || data.canIssueUhid) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">
            UHID: <span className="font-medium text-foreground">{data.uhid ?? "not issued yet"}</span>
          </span>
          {data.canIssueUhid && <IssueUhid guestId={guestId} onIssued={() => load()} />}
          {data.canEditUhid && data.uhid && <EditUhid guestId={guestId} uhid={data.uhid} onChanged={() => load()} />}
        </div>
      )}
      {data.visits.length > 0 && (
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <History className="h-3.5 w-3.5" /> Past visits (guest list) · {data.visits.length}
          </p>
          <ul className="space-y-2">
            {data.visits.map((v) => (
              <li key={v.id} className="text-sm">
                <div className="font-medium">
                  {fmtVisitDay(v.arrivalDate)} → {fmtVisitDay(v.departureDate)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {[visitStay(v), PAYMENT_LABELS[v.paymentType], v.occupancy?.replace("_", " "), v.age != null ? `age ${v.age}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {v.details && Object.keys(v.details).length > 0 && (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Additional details</summary>
                    <dl className="mt-1 space-y-0.5">
                      {Object.entries(v.details).map(([k, val]) => (
                        <div key={k}>
                          <dt className="inline font-medium">{k}: </dt>
                          <dd className="inline">{val}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
                {v.issues.length > 0 && <p className="text-xs text-amber-700">Check on the sheet: {v.issues.join("; ")}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
