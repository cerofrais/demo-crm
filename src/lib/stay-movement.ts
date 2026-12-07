/**
 * The front office's movement sheet: one line per person, in who is in the
 * house, who is overdue, who comes tomorrow and who comes later. Client-safe.
 */
import type { StayDTO, StayPersonDTO } from "./stays";
import { addIstDays, istDate, istTime } from "./stay-billing";
import { canonicalGender } from "./shared-contact";
import { type Gender, genderFromTitle } from "./visit-person";

export interface SheetRow {
  stayId: string;
  who: StayPersonDTO["who"];
  name: string;
  reference: string;
  roomType: string;
  roomCode: string;
  tentative: boolean;
  gender: Gender | null;
  /** Booked. */
  checkIn: string;
  checkOut: string;
  nights: number;
  /** Actual. */
  arrivedAt: string | null;
  leftAt: string | null;
  transport: string;
}

export type SheetSectionKey = "inHouse" | "due" | "tomorrow" | "upcoming";

export interface SheetSection {
  key: SheetSectionKey;
  title: string;
  rows: SheetRow[];
}

export const SHEET_TITLES: Record<SheetSectionKey, string> = {
  inHouse: "In house now",
  due: "Due — not checked in",
  tomorrow: "Arriving tomorrow",
  upcoming: "Later arrivals",
};

const mode = (m: "self" | "tre") => (m === "tre" ? "TRE" : "SELF");

export function transportOf(s: Pick<StayDTO, "pickupMode" | "dropMode">): string {
  return s.pickupMode === s.dropMode ? mode(s.pickupMode) : `${mode(s.pickupMode)} in · ${mode(s.dropMode)} out`;
}

function rowOf(s: StayDTO, p: StayPersonDTO): SheetRow {
  return {
    stayId: s.id,
    who: p.who,
    name: p.name,
    reference: s.reference,
    roomType: s.roomCategory === "premium" ? "Premium" : "Executive",
    roomCode: s.roomCode,
    tentative: s.tentative,
    // The title written before the name, as on Visit History, then the record.
    gender: genderFromTitle(p.name) ?? canonicalGender(p.gender),
    checkIn: p.checkIn,
    checkOut: p.checkOut,
    nights: p.nights,
    arrivedAt: p.arrivedAt,
    leftAt: p.leftAt,
    transport: transportOf(s),
  };
}

/** Every open booking's people, sorted into the sheet's sections. Those who have left are gone from it. */
export function movementSheet(stays: StayDTO[], now: Date = new Date()): SheetSection[] {
  const today = istDate(now);
  const tomorrow = addIstDays(today, 1);
  const found: Record<SheetSectionKey, SheetRow[]> = { inHouse: [], due: [], tomorrow: [], upcoming: [] };
  for (const s of stays) {
    if (s.recordOnly || (s.status !== "booked" && s.status !== "checked_in")) continue;
    for (const p of s.people) {
      if (p.leftAt) continue;
      const day = istDate(new Date(p.checkIn));
      const key: SheetSectionKey = p.arrivedAt ? "inHouse" : day <= today ? "due" : day === tomorrow ? "tomorrow" : "upcoming";
      found[key].push(rowOf(s, p));
    }
  }
  // Two people in one booking stay on neighbouring lines.
  const byRoom = (a: SheetRow, b: SheetRow) => a.roomCode.localeCompare(b.roomCode) || a.stayId.localeCompare(b.stayId) || Number(a.who === "companion") - Number(b.who === "companion");
  const byArrival = (a: SheetRow, b: SheetRow) => istDate(new Date(a.checkIn)).localeCompare(istDate(new Date(b.checkIn))) || byRoom(a, b);
  found.inHouse.sort(byRoom);
  for (const key of ["due", "tomorrow", "upcoming"] as const) found[key].sort(byArrival);
  return (Object.keys(found) as SheetSectionKey[]).map((key) => ({ key, title: SHEET_TITLES[key], rows: found[key] }));
}

/** "10:00", with the date too when it was not the booked day. */
export function actualLabel(actual: string | null, booked: string): string {
  if (!actual) return "";
  const at = new Date(actual);
  const day = istDate(at);
  return day === istDate(new Date(booked)) ? istTime(at) : `${day.slice(8)}/${day.slice(5, 7)} ${istTime(at)}`;
}

export const SHEET_HEADER = [
  "SL No", "Name", "Reference", "Room type", "Confirm / tentative", "Room no", "Male", "Female",
  "C/in date", "C/in time (booked)", "C/in time (actual)", "C/out date", "C/out time (booked)", "C/out time (actual)", "Total days", "Transportation",
];

/** One line of the sheet as the download writes it. */
export function sheetCells(r: SheetRow, index: number): (string | number)[] {
  const inAt = new Date(r.checkIn);
  const outAt = new Date(r.checkOut);
  return [
    index + 1, r.name, r.reference, r.roomType, r.tentative ? "TENTATIVE" : "CONFIRM", r.roomCode,
    r.gender === "male" ? 1 : "", r.gender === "female" ? 1 : "",
    istDate(inAt), istTime(inAt), actualLabel(r.arrivedAt, r.checkIn),
    istDate(outAt), istTime(outAt), actualLabel(r.leftAt, r.checkOut),
    r.nights, r.transport,
  ];
}
