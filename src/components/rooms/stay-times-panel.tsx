"use client";

import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { type StayDTO, dateOf, fmtDateTime, timeOf } from "./shared";

type Person = StayDTO["people"][number];
type Doing = "check_in" | "check_out" | "correct_times";

const nowParts = () => {
  const now = new Date().toISOString();
  return { date: dateOf(now), time: timeOf(now) };
};

/**
 * Who is booked for when against when they really came and went, and the
 * front desk's buttons for recording it. The time offered is now; it can be
 * changed before saving, and corrected afterwards.
 */
export function StayTimesPanel({
  stay,
  canManage,
  busy,
  onAction,
}: {
  stay: StayDTO;
  canManage: boolean;
  busy: boolean;
  onAction: (body: Record<string, unknown>, done: string) => Promise<unknown>;
}) {
  const [doing, setDoing] = useState<Doing | null>(null);
  const [who, setWho] = useState<Person["who"][]>([]);
  const [at, setAt] = useState(nowParts);
  const [fixes, setFixes] = useState<Record<string, { date: string; time: string }>>({});

  const record = stay.recordOnly;
  const open = stay.status === "booked" || stay.status === "checked_in";
  const waiting = open ? stay.people.filter((p) => !p.arrivedAt) : [];
  const inside = stay.status === "checked_in" ? stay.people.filter((p) => p.arrivedAt && !p.leftAt) : [];
  const recorded = stay.people.flatMap((p) =>
    [
      p.arrivedAt && { key: `${p.who}ArrivedAt`, label: `${p.name} · came`, value: p.arrivedAt },
      p.leftAt && { key: `${p.who}LeftAt`, label: `${p.name} · left`, value: p.leftAt },
    ].filter((x): x is { key: string; label: string; value: string } => !!x),
  );

  function start(next: Doing) {
    setDoing(next);
    setAt(nowParts());
    setWho((next === "check_in" ? waiting : inside).map((p) => p.who));
    setFixes(Object.fromEntries(recorded.map((r) => [r.key, { date: dateOf(r.value), time: timeOf(r.value) }])));
  }

  async function save() {
    if (doing === "correct_times") {
      const changed = recorded.filter((r) => fixes[r.key] && (fixes[r.key].date !== dateOf(r.value) || fixes[r.key].time !== timeOf(r.value)));
      if (!changed.length) return setDoing(null);
      await onAction({ action: doing, times: Object.fromEntries(changed.map((r) => [r.key, fixes[r.key]])) }, "Times corrected.");
    } else if (doing) {
      await onAction({ action: doing, who, at }, doing === "check_in" ? "Checked in." : "Checked out.");
    }
    setDoing(null);
  }

  const offered = doing === "check_in" ? waiting : inside;
  const complete = doing === "correct_times" ? Object.values(fixes).every((f) => f.date && f.time) : who.length > 0 && !!at.date && !!at.time;

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-xs">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="py-1 pr-3">Guest</th>
              <th className="py-1 pr-3">Booked</th>
              {!record && <th className="py-1">Actual</th>}
            </tr>
          </thead>
          <tbody>
            {stay.people.map((p) => (
              <tr key={p.who} className="border-t border-border align-top">
                <td className="py-1.5 pr-3 font-medium">{p.name}</td>
                <td className="py-1.5 pr-3">
                  <div>In {fmtDateTime(p.checkIn)}</div>
                  <div>Out {fmtDateTime(p.checkOut)}</div>
                </td>
                {!record && (
                  <td className="py-1.5">
                    <div className={p.arrivedAt ? "" : "text-muted-foreground"}>{p.arrivedAt ? `In ${fmtDateTime(p.arrivedAt)}` : "Not checked in"}</div>
                    {p.arrivedAt && <div className={p.leftAt ? "" : "text-muted-foreground"}>{p.leftAt ? `Out ${fmtDateTime(p.leftAt)}` : "Not checked out"}</div>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage && !record && !doing && (
        <div className="flex flex-wrap gap-2">
          {waiting.length > 0 && (
            <Button size="sm" onClick={() => start("check_in")} disabled={busy}>
              Check in
            </Button>
          )}
          {inside.length > 0 && (
            <Button size="sm" onClick={() => start("check_out")} disabled={busy}>
              Check out
            </Button>
          )}
          {recorded.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => start("correct_times")} disabled={busy}>
              Correct actual times
            </Button>
          )}
        </div>
      )}

      {doing && (
        <div className="space-y-2 border-t border-border pt-3">
          {doing === "correct_times" ? (
            recorded.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-full text-xs sm:w-52">{r.label}</span>
                <Input
                  className="w-40"
                  type="date"
                  aria-label={`${r.label}, date`}
                  value={fixes[r.key]?.date ?? ""}
                  onChange={(e) => setFixes((f) => ({ ...f, [r.key]: { ...f[r.key], date: e.target.value } }))}
                />
                <Input
                  className="w-32"
                  type="time"
                  aria-label={`${r.label}, time`}
                  value={fixes[r.key]?.time ?? ""}
                  onChange={(e) => setFixes((f) => ({ ...f, [r.key]: { ...f[r.key], time: e.target.value } }))}
                />
              </div>
            ))
          ) : (
            <>
              {offered.length > 1 && (
                <div className="flex flex-wrap gap-4">
                  {offered.map((p) => (
                    <label key={p.who} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={who.includes(p.who)}
                        onChange={(e) => setWho((w) => (e.target.checked ? [...w, p.who] : w.filter((x) => x !== p.who)))}
                      />
                      {p.name}
                    </label>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Actual {doing === "check_in" ? "check-in" : "check-out"}
                </span>
                <Input className="w-40" type="date" aria-label="Actual date" value={at.date} onChange={(e) => setAt((a) => ({ ...a, date: e.target.value }))} />
                <Input className="w-32" type="time" aria-label="Actual time" value={at.time} onChange={(e) => setAt((a) => ({ ...a, time: e.target.value }))} />
              </div>
              {doing === "check_in" && who.includes("guest") && stay.enquiryId && (
                <p className="text-[11px] text-muted-foreground">Checking {stay.guestName} in moves their lead to Converted.</p>
              )}
            </>
          )}
          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={busy || !complete}>
              {doing === "check_in" ? "Confirm check-in" : doing === "check_out" ? "Confirm check-out" : "Save times"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDoing(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
