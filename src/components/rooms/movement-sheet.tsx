"use client";

import { Fragment } from "react";
import { type SheetRow, actualLabel, movementSheet } from "@/lib/stay-movement";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui";
import { type StayDTO, TENTATIVE_BADGE, dateOf, timeOf } from "./shared";

/** People sharing a booking are shaded alike, so a room reads as one. */
const SHARED_TINTS = ["bg-yellow-100", "bg-orange-100", "bg-slate-200", "bg-sky-100", "bg-lime-100"];

const day = (iso: string) => {
  const [y, m, d] = dateOf(iso).split("-");
  return `${d}/${m}/${y}`;
};

function tints(rows: SheetRow[]): Map<string, string> {
  const counts = rows.reduce<Record<string, number>>((n, r) => ({ ...n, [r.stayId]: (n[r.stayId] ?? 0) + 1 }), {});
  const shared = [...new Set(rows.filter((r) => counts[r.stayId] > 1).map((r) => r.stayId))];
  return new Map(shared.map((id, i) => [id, SHARED_TINTS[i % SHARED_TINTS.length]]));
}

const HEADINGS = ["Sl no", "Name", "Reference", "Room type", "Confirm / tentative", "Room no", "Male", "Female", "C/in date", "C/in time", "C/out date", "C/out time", "Total days", "Transportation"];

const cell = "border border-border px-1.5 py-1.5 text-center whitespace-nowrap";

/** The booked time, and under it the actual one once there is one. */
function Times({ booked, actual }: { booked: string; actual: string | null }) {
  return (
    <>
      <div>{timeOf(booked)}</div>
      {actual && <div className="text-[11px] font-semibold text-blue-800">actual {actualLabel(actual, booked)}</div>}
    </>
  );
}

export function MovementSheet({ stays, onOpen }: { stays: StayDTO[]; onOpen: (stayId: string) => void }) {
  const sections = movementSheet(stays);
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[960px] border-collapse text-xs">
        <thead>
          {/* Headings wrap, so all fourteen columns fit a desk screen. */}
          <tr className="bg-secondary/60 text-[10px] uppercase text-muted-foreground">
            {HEADINGS.map((h) => (
              <th key={h} className={cn(cell, "whitespace-normal font-semibold")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sections
            // Nobody overdue is the ordinary day, so that list only shows when it has someone.
            .filter((s) => s.key !== "due" || s.rows.length > 0)
            .map((section) => {
              const shade = tints(section.rows);
              const males = section.rows.filter((r) => r.gender === "male").length;
              const females = section.rows.filter((r) => r.gender === "female").length;
              return (
                <Fragment key={section.key}>
                  <tr>
                    <th colSpan={HEADINGS.length} className={cn("border border-border px-2 py-2 text-sm font-semibold", section.key === "due" ? "bg-amber-100" : "bg-card")}>
                      {section.title}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        {section.rows.length} {section.rows.length === 1 ? "guest" : "guests"}
                        {section.rows.length > 0 && ` · ${males} male · ${females} female`}
                      </span>
                    </th>
                  </tr>
                  {section.rows.length === 0 ? (
                    <tr>
                      <td colSpan={HEADINGS.length} className={cn(cell, "py-3 text-muted-foreground")}>
                        Nobody.
                      </td>
                    </tr>
                  ) : (
                    section.rows.map((r, i) => (
                      <tr key={`${r.stayId}-${r.who}`} onClick={() => onOpen(r.stayId)} className={cn("cursor-pointer hover:brightness-95", shade.get(r.stayId) ?? "bg-card")}>
                        <td className={cell}>{i + 1}</td>
                        <td className={cn(cell, "font-medium uppercase")}>{r.name}</td>
                        <td className={cn(cell, "uppercase")}>{r.reference}</td>
                        <td className={cn(cell, "uppercase")}>{r.roomType}</td>
                        <td className={cell}>
                          <span className={cn("rounded px-1.5 py-0.5 font-medium", r.tentative && TENTATIVE_BADGE)}>{r.tentative ? "TENTATIVE" : "CONFIRM"}</span>
                        </td>
                        <td className={cn(cell, "font-semibold")}>{r.roomCode}</td>
                        <td className={cell}>{r.gender === "male" ? 1 : ""}</td>
                        <td className={cell}>{r.gender === "female" ? 1 : ""}</td>
                        <td className={cell}>{day(r.checkIn)}</td>
                        <td className={cell}>
                          <Times booked={r.checkIn} actual={r.arrivedAt} />
                        </td>
                        <td className={cell}>{day(r.checkOut)}</td>
                        <td className={cell}>
                          <Times booked={r.checkOut} actual={r.leftAt} />
                        </td>
                        <td className={cell}>{r.nights}</td>
                        <td className={cell}>{r.transport}</td>
                      </tr>
                    ))
                  )}
                </Fragment>
              );
            })}
        </tbody>
      </table>
    </Card>
  );
}
